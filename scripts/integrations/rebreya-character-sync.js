/**
 * Character sync service (integration ТЗ §5.2, §8).
 *
 * The site owns the build. Play state travels in both directions. The
 * site-character-mapper handles scalar data; this service updates documents.
 */
import { MODULE_ID } from "../constants.js";
import {
  buildCharacterActorUpdate,
  buildSiteCharacterFlags,
  buildStatePatch,
  buildActorStateUpdate,
  detectStateConflict,
  buildSlotValueUpdate,
  readUsedSlots,
} from "../data/site-character-mapper.js";
import {
  spentHitDice,
  distributeSpentHitDice,
  CONDITION_LABELS,
  diffStatuses,
  fromSiteConditions,
  toSiteConditions,
  stateSignature,
} from "../data/site-state-mapping.js";
import { SITE_SPELLS_COMPENDIUM_NAME } from "../data/site-spells-compendium.js";
import { SiteBuildImporter } from "./site-build-importer.js";
import { LinkRevoked } from "./rebreya-site-api.js";
import { reconcileState, stateBaseline } from "../data/site-state-reconcile.js";

const SPELLS_PACK_ID = `world.${SITE_SPELLS_COMPENDIUM_NAME}`;
/** Link-flag fields that survive a re-import (sync state, not build data). */
const PRESERVED_LINK_KEYS = ["lastStateHash", "lastSyncedSignature", "syncBaseline", "unconfirmedState", "linkHolderUserId", "autoSync", "extraConditions"];
const stripPrefix = (slug) => String(slug ?? "").replace(/^\d+-/u, "");

export class RebreyaCharacterSync {
  #pending = new WeakMap();
  #origins = new WeakMap();
  #unsavedAttempts = new WeakMap();

  constructor(moduleApi = null) {
    this.moduleApi = moduleApi;
  }

  get #site() {
    return this.moduleApi?.site ?? game.rebreyaMain?.site ?? null;
  }

  get #baseUrl() {
    return this.#site?.api?.baseUrl ?? "https://rebreya.com";
  }

  /** Authenticated list of the user's site characters. */
  async listCharacters({ summary = false } = {}) {
    const site = this.#site;
    if (!site) throw new Error("Site integration service is not available.");
    if (!site.isAuthenticated()) throw new Error("Требуется авторизация на сайте rebreya.com.");
    const payload = await site.api.listCharacters({ summary });
    return Array.isArray(payload) ? payload : payload?.results ?? [];
  }

  getLink(actor) {
    return actor?.getFlag?.(MODULE_ID, "siteCharacter") ?? null;
  }

  #sameSource(link, id) {
    return link?.id != null && String(link.id) === String(id) && (!link.baseUrl || link.baseUrl === this.#baseUrl);
  }

  #checkSource(actor) {
    const link = this.getLink(actor);
    if (link?.baseUrl && link.baseUrl !== this.#baseUrl) {
      throw new Error("Лист связан с другим сайтом. Проверьте адрес в настройках мира или свяжите персонажа заново по коду.");
    }
  }

  /** This browser's link token for the Actor (share-code link), or null. */
  getLinkToken(actor) {
    if (!actor?.id) return null;
    const saved = this.#site?.getLinkToken?.(actor.id);
    const link = this.getLink(actor);
    if (!this.#sameSource(link, saved?.siteId ?? link?.id)) return null;
    if (saved?.baseUrl && saved.baseUrl !== this.#baseUrl) return null;
    return saved?.token ?? null;
  }

  // Capture the destination before queuing. A state hash identifies values,
  // not a character. A late read/dialog must never target a replacement link.
  #binding(actor) {
    return { actor, id: String(this.getLink(actor)?.id ?? ""), token: this.getLinkToken(actor), baseUrl: this.#baseUrl };
  }

  #check(actor, binding) {
    const now = this.#binding(actor);
    if (binding.actor !== actor || now.id !== binding.id || now.token !== binding.token || now.baseUrl !== binding.baseUrl) {
      throw new Error("Связь персонажа изменилась во время синхронизации. Обновите лист.");
    }
  }

  #remember(binding, remote) {
    this.#check(binding.actor, binding);
    if (remote && typeof remote === "object") this.#origins.set(remote, {
      ...binding, seenHash: this.getLink(binding.actor)?.lastStateHash, seenLocal: this.localSignature(binding.actor),
    });
    return remote;
  }

  async #enqueue(actor, run, remote = null) {
    if (!actor) throw new Error("Не передан лист персонажа.");
    const binding = this.#origins.get(remote) ?? this.#binding(actor);
    const previous = this.#pending.get(actor);
    const next = Promise.resolve(previous).catch(() => {}).then(() => {
      this.#check(actor, binding);
      return run(binding);
    });
    this.#pending.set(actor, next);
    try { return await next; }
    finally { if (this.#pending.get(actor) === next) this.#pending.delete(actor); }
  }

  /** Can this client talk to the site for this Actor (link token or login)? */
  canSync(actor) {
    const link = this.getLink(actor);
    if (link && !this.#sameSource(link, link.id)) return false;
    return Boolean(this.getLinkToken(actor) || this.#site?.isAuthenticated?.());
  }

  /**
   * Run a site call with the Actor's link token; a revoked token is dropped
   * from this browser so the UI asks for a new code.
   */
  async #withLinkToken(binding, fn) {
    const { actor, token } = binding;
    this.#check(actor, binding);
    try {
      return await fn(token);
    } catch (error) {
      if ((error instanceof LinkRevoked || error?.name === "LinkRevoked") && this.getLinkToken(actor) === token) {
        await this.#site?.clearLinkToken?.(actor.id, token);
      }
      throw error;
    }
  }

  /**
   * Latest build for an already-linked Actor: link token first (no password),
   * else the logged-in account's character list.
   */
  async fetchLinkedCharacter(actor) {
    return this.#enqueue(actor, binding => this.#fetchCharacter(actor, binding));
  }

  async #fetchCharacter(actor, binding) {
    this.#checkSource(actor);
    if (binding.token) {
      const character = await this.#withLinkToken(binding, token => this.#site.api.getLinkedCharacter(token));
      this.#check(actor, binding);
      if (String(character?.id) !== binding.id) throw new Error("Получен другой персонаж. Проверьте связь с сайтом.");
      return character;
    }
    const link = this.getLink(actor);
    if (!link?.id) throw new Error("Лист не связан с персонажем сайта.");
    const character = await this.#accountCharacter(binding.id);
    this.#check(actor, binding);
    return character;
  }

  async #accountCharacter(id) {
    if (!this.#site?.isAuthenticated()) throw new Error("Требуется авторизация на сайте rebreya.com.");
    const character = await this.#site.api.getCharacter(id);
    if (character?.id == null || String(character.id) !== String(id)) {
      throw new Error("Не удалось получить выбранного персонажа.");
    }
    return character;
  }

  /** The picker only supplies an id. Do not import the snapshot shown when it opened. */
  async importFromAccount(actor, id, { opening = this.localSignature(actor), ...options } = {}) {
    return this.#enqueue(actor, async binding => {
      const checkSheet = () => {
        this.#check(actor, binding);
        if (binding.id || actor.isOwner === false || opening !== this.localSignature(actor)) {
          throw new Error("Лист изменился во время выбора персонажа. Проверьте его и откройте панель заново.");
        }
      };
      checkSheet();
      const character = await this.#accountCharacter(id);
      checkSheet();
      const result = await this.#importBuild(actor, character, { ...options, syncMode: "manual-state-push" });
      const linked = { ...binding, id: String(character.id) };
      this.#check(actor, linked);
      try {
        const state = await this.#applySiteState(actor, linked);
        result.warnings.push(...state.warnings);
      } catch (error) {
        result.warnings.push(`Не удалось подтянуть состояние с сайта: ${error.message}`);
      }
      return { ...result, character };
    });
  }

  /** Re-import the build of an already-linked Actor. */
  async refreshBuild(actor, opts = {}) {
    return this.#enqueue(actor, binding => this.#refreshBuild(actor, opts, binding));
  }

  async #refreshBuild(actor, opts, binding) {
    const opening = this.localSignature(actor);
    const character = await this.#fetchCharacter(actor, binding);
    if (opening !== this.localSignature(actor) || (this.getLink(actor)?.lastSyncedSignature && this.isLocallyDirty(actor))) {
      throw new Error("Сначала синхронизируйте изменения на листе, затем повторите обновление персонажа.");
    }
    // Refresh only rules and build data. Do not initialize resources again:
    // those may change while compendium lookups or document writes are pending.
    const result = await this.#importBuild(actor, character, {
      ...opts, syncMode: binding.token ? "link-token" : "manual-state-push",
    }, true);
    return { character, ...result };
  }

  async #getRemoteState(binding) {
    this.#checkSource(binding.actor);
    this.#check(binding.actor, binding);
    const state = binding.token
      ? await this.#withLinkToken(binding, token => this.#site.api.getLinkedState(token))
      : await this.#site.api.getCharacterState(binding.id);
    return this.#remember(binding, state);
  }

  async #patchRemoteState(binding, patch) {
    this.#check(binding.actor, binding);
    const state = binding.token
      ? await this.#withLinkToken(binding, token => this.#site.api.patchLinkedState(token, patch))
      : await this.#site.api.patchCharacterState(binding.id, patch);
    return this.#remember(binding, state);
  }

  /**
   * Another Actor in this world already linked to the same site character id
   * (ТЗ §9.3 trigger: site character linked to a different Actor). Returns the
   * conflicting Actor or null.
   */
  findActorLinkedTo(siteId, exceptActorId = null) {
    if (siteId == null) return null;
    const target = Number(siteId);
    for (const actor of game.actors ?? []) {
      if (exceptActorId && actor.id === exceptActorId) continue;
      const link = actor.getFlag?.(MODULE_ID, "siteCharacter");
      if (this.#sameSource(link, target)) return actor;
    }
    return null;
  }

  async linkActor(actor, character, options = {}) {
    return this.#enqueue(actor, () => this.#linkActor(actor, character, options));
  }

  async #activateCode(binding, siteId, token, holder) {
    const { actor } = binding;
    if (!this.#sameSource(this.getLink(actor), siteId) || actor.isOwner === false) {
      throw new Error("Персонаж изменился. Проверьте, для какого листа выдан код.");
    }
    const renewed = { ...binding, token };
    try {
      await this.#site.setLinkToken(actor.id, { token, siteId });
      this.#check(actor, renewed);
      await actor.update({
        [`flags.${MODULE_ID}.siteCharacter.linkHolderUserId`]: holder,
        [`flags.${MODULE_ID}.siteCharacter.syncMode`]: "link-token",
      }, { rebreyaSiteSync: true });
      this.#check(actor, renewed);
      const saved = this.getLink(actor);
      if (saved?.linkHolderUserId !== holder || saved?.syncMode !== "link-token") {
        throw new Error("Не удалось обновить связь в листе. Проверьте права на изменение персонажа.");
      }
      return renewed;
    } catch (error) {
      // Keep a working local connection if the world vetoes the change.
      // Never revert another connection that arrived while we were waiting.
      if (this.#site.getLinkToken?.(actor.id)?.token === token) {
        if (binding.token && this.#sameSource(this.getLink(actor), siteId) && binding.baseUrl === this.#baseUrl) {
          await this.#site.setLinkToken(actor.id, { token: binding.token, siteId }, token);
        } else {
          await this.#site.clearLinkToken(actor.id, token);
        }
      }
      throw error;
    }
  }

  /** Activate a freshly imported build and initialize its state once. */
  async finishCodeImport(actor, siteId, token, holder) {
    const opening = this.localSignature(actor);
    return this.#enqueue(actor, async binding => {
      const linked = await this.#activateCode(binding, siteId, token, holder);
      if (opening !== this.localSignature(actor)) {
        return { ok: false, warnings: ["Лист изменился во время привязки. Состояние не заменено. Синхронизируйте его вручную."] };
      }
      try {
        return await this.#applySiteState(actor, linked);
      } catch (error) {
        return { ok: false, warnings: [`Не удалось подтянуть состояние с сайта: ${error.message}`] };
      }
    });
  }

  /** Renew a code for this same Actor without replacing its build or resetting play. */
  async reconnect(actor, siteId, token, holder) {
    return this.#enqueue(actor, async binding => {
      const renewed = await this.#activateCode(binding, siteId, token, holder);
      return this.#pushState(actor, renewed, {});
    });
  }

  async #linkActor(actor, character, { syncMode = "manual-state-push" }) {
    const flags = buildSiteCharacterFlags(character, {
      moduleId: MODULE_ID,
      baseUrl: this.#baseUrl,
      syncMode,
      ownerUserId: game.user?.id ?? "",
    });
    await this.#updateBinding(actor, { flags });
    return this.getLink(actor);
  }

  async #updateBinding(actor, update) {
    const previous = this.getLink(actor);
    const next = update.flags[MODULE_ID].siteCharacter;
    const replacing = previous && !this.#sameSource(previous, next.id);
    // Foundry merges objects recursively. Omission alone would leave the
    // previous character's history, conditions and elected user in place.
    const old = replacing ? this.#site?.getLinkToken?.(actor.id)?.token : null;
    if (replacing) {
      for (const key of PRESERVED_LINK_KEYS) if (key in previous) next[`-=${key}`] = null;
    }
    await actor.update(update, { rebreyaSiteSync: true });
    const saved = this.getLink(actor);
    // A vetoed refresh can leave a perfectly valid link to the *old* build.
    // Do not start replacing embedded documents until this build is visible.
    if (!this.#sameSource(saved, next.id) || saved.baseUrl !== next.baseUrl || saved.syncMode !== next.syncMode ||
        saved.lastSiteUpdatedAt !== next.lastSiteUpdatedAt || saved.lastSyncAt !== next.lastSyncAt ||
        saved.ownerUserId !== next.ownerUserId || saved.slug !== next.slug ||
        JSON.stringify(saved.chosenOptions) !== JSON.stringify(next.chosenOptions)) {
      throw new Error("Не удалось сохранить связь с персонажем. Проверьте права на изменение листа.");
    }
    if (replacing) this.#unsavedAttempts.delete(actor);
    if (old && old === this.#site?.getLinkToken?.(actor.id)?.token) {
      await this.#site.clearLinkToken?.(actor.id, old);
    }
  }

  async unlinkActor(actor) {
    return this.#enqueue(actor, async () => {
      await actor.unsetFlag(MODULE_ID, "siteCharacter");
      if (this.getLink(actor)) throw new Error("Не удалось удалить связь в листе. Проверьте права на изменение персонажа.");
      this.#unsavedAttempts.delete(actor);
      await this.#site?.clearLinkToken?.(actor.id);
    });
  }

  /**
   * Import a site character's build into an Actor: scalar fields + linkage
   * flags + class/subclass/race/background Items (with their granted features)
   * + embedded site spells. Re-import replaces only what a previous import
   * created; user-added items are untouched.
   * @returns {Promise<{actorId:string, spellsAdded:number, itemsCreated:number, classes:string[], warnings:string[]}>}
   */
  async importBuild(actor, character, options = {}) {
    const opening = this.localSignature(actor);
    return this.#enqueue(actor, () => {
      if (actor.isOwner === false || opening !== this.localSignature(actor)) {
        throw new Error("Лист изменился в ожидании импорта. Данные не заменены. Откройте лист заново.");
      }
      return this.#importBuild(actor, character, options);
    });
  }

  async #importBuild(actor, character, { overrideAc = false, embedSpells = true, importItems = true, syncMode = "manual-state-push", ownerUserId = null } = {}, refresh = false) {
    if (!actor) throw new Error("Не передан лист персонажа для импорта.");
    const warnings = [];

    const update = buildCharacterActorUpdate(character, { overrideAc, baseUrl: this.#baseUrl });
    if (refresh) {
      for (const key of ["hp", "death", "inspiration", "exhaustion"]) delete update.system.attributes[key];
      delete update.system.currency;
    }
    const previous = this.getLink(actor);
    update.flags = buildSiteCharacterFlags(character, {
      moduleId: MODULE_ID,
      baseUrl: this.#baseUrl,
      syncMode,
      ownerUserId: ownerUserId ?? previous?.ownerUserId ?? game.user?.id ?? "",
    });
    // Re-import of the same site character keeps the sync bookkeeping.
    if (this.#sameSource(previous, character?.id)) {
      const kept = {};
      for (const key of PRESERVED_LINK_KEYS) if (previous[key] !== undefined) kept[key] = previous[key];
      if (refresh) {
        kept.lastSyncAt = previous.lastSyncAt ?? "";
        kept.lastSyncHash = previous.lastSyncHash ?? "";
      }
      Object.assign(update.flags[MODULE_ID].siteCharacter, kept);
    }
    await this.#updateBinding(actor, update);

    // Looking up compendiums can take long enough for a second client to
    // change the link. The local per-Actor queue cannot serialize that client.
    const binding = this.#binding(actor);
    const importedAt = this.getLink(actor).lastSiteUpdatedAt;
    const ensureCurrent = () => {
      this.#check(actor, binding);
      this.#checkSource(actor);
      if (actor.isOwner === false || this.getLink(actor)?.lastSiteUpdatedAt !== importedAt) {
        throw new Error("Лист изменился во время импорта. Проверьте его перед повторным обновлением.");
      }
    };

    // Classes before spells: dnd5e assigns a spell's sourceClass on creation.
    let itemsCreated = 0;
    let classes = [];
    if (importItems) {
      try {
        const importer = new SiteBuildImporter({ api: this.#site?.api ?? null, baseUrl: this.#baseUrl });
        const res = await importer.import(actor, character, { preservePlay: refresh, ensureCurrent });
        itemsCreated = res.created;
        classes = res.classes;
        warnings.push(...res.warnings);
      } catch (error) {
        ensureCurrent();
        console.error(`${MODULE_ID} | Site build item import failed.`, error);
        warnings.push(`Не удалось перенести класс/расу/предысторию: ${error.message}`);
        return { actorId: actor.id, spellsAdded: 0, itemsCreated, classes, warnings };
      }
    }

    // Available slots = max (now derived from the class Items) − spent on the site.
    ensureCurrent();
    if (!refresh) {
      try {
        const slots = buildSlotValueUpdate(actor.system?.spells ?? {}, character?.data?.usedSlots,
          { fillMissing: true, inferPact: this.#classItems(actor).length <= 1 });
        if (Object.keys(slots).length) await actor.update({ system: { spells: slots } }, { rebreyaSiteSync: true });
      } catch (error) {
        warnings.push(`Не удалось выставить ячейки заклинаний: ${error.message}`);
      }
    }

    let spellsAdded = 0;
    if (embedSpells) {
      ensureCurrent();
      try {
        spellsAdded = await this.#embedSpells(actor, character, warnings, ensureCurrent);
      } catch (error) {
        warnings.push(`Не удалось перенести заклинания: ${error.message}`);
      }
      ensureCurrent();
    }
    return { actorId: actor.id, spellsAdded, itemsCreated, classes, warnings };
  }

  /** Class Items of the Actor (for hit dice). */
  #classItems(actor) {
    return (actor?.items ?? []).filter?.((i) => i.type === "class") ?? [];
  }

  #canonical(actor, state) {
    if (!state?.usedSlots || this.#classItems(actor).length > 1) return state;
    return { ...state, usedSlots: readUsedSlots(state.usedSlots, actor.system?.spells) };
  }

  /**
   * The Actor's in-play state as the site PATCH body. `extraConditions` are
   * site conditions with no dnd5e status (kept so a push does not drop them).
   */
  localStatePatch(actor, { previousHash = "", extraConditions = undefined } = {}) {
    const link = this.getLink(actor) ?? {};
    const statuses = actor?.statuses ? [...actor.statuses] : [];
    const extras = extraConditions ?? link.extraConditions;
    return buildStatePatch(actor?.system ?? {}, {
      statuses,
      extraConditions: Array.isArray(extras) ? extras : [],
      usedHitDice: spentHitDice(this.#classItems(actor)),
      moduleId: MODULE_ID,
      moduleVersion: globalThis.game?.modules?.get?.(MODULE_ID)?.version ?? "",
      actorUuid: actor?.uuid ?? "",
      previousHash,
    });
  }

  /** Fingerprint of the Actor's current synced state. */
  localSignature(actor) {
    return stateSignature(this.localStatePatch(actor));
  }

  /** Changed in Foundry since the last push/pull (unknown baseline counts as changed). */
  isLocallyDirty(actor) {
    const link = this.getLink(actor);
    return Boolean(this.#attemptFor(actor, link)) || !link?.lastSyncedSignature || link.lastSyncedSignature !== this.localSignature(actor);
  }

  // A document hook can refuse even the recovery flag. Keep a session copy
  // for this binding and baseline only; never replay it onto a different link.
  #attemptFor(actor, link) {
    const saved = this.#unsavedAttempts.get(actor);
    if (saved && saved.id === String(link?.id) && saved.baseUrl === this.#baseUrl &&
        saved.baseline === link?.syncBaseline && saved.hash === link?.lastStateHash) return saved.snapshot;
    return link?.unconfirmedState;
  }

  async #preserveAttempt(binding, patch, outgoing) {
    const { actor, id, baseUrl } = binding;
    this.#check(actor, binding);
    const link = this.getLink(actor);
    const snapshot = stateBaseline(patch, outgoing);
    this.#unsavedAttempts.set(actor, { id, baseUrl, baseline: link.syncBaseline, hash: link.lastStateHash, snapshot });
    try {
      const next = { ...link, unconfirmedState: snapshot };
      await actor.update({ [`flags.${MODULE_ID}.siteCharacter`]: next }, { rebreyaSiteSync: true });
      if (this.getLink(actor)?.unconfirmedState !== snapshot) throw new Error("Запись в лист отклонена.");
      this.#unsavedAttempts.delete(actor);
    } catch (cause) {
      throw Object.assign(new Error("Не удалось сохранить подтверждение в листе. Повторите синхронизацию до перезагрузки.", { cause }),
        { name: "SiteStateApplyError" });
    }
  }

  /** Read the site's state (link token, else logged-in account). */
  async fetchRemoteState(actor) {
    return this.#enqueue(actor, binding => this.#getRemoteState(binding));
  }

  async #acknowledge(actor, state, extra, accepted) {
    const link = this.getLink(actor);
    if (!link) throw new Error("Связь персонажа изменилась во время синхронизации. Обновите лист.");
    const stateHash = state.stateHash ?? "";
    const updatedLink = {
      ...link,
      ...extra,
      lastSyncAt: new Date().toISOString(),
      lastStateHash: stateHash,
      lastSyncHash: stateHash,
    };
    // Never sample the live document here: play may have continued during
    // awaits. Only the submitted or deliberately applied leaves are accepted.
    updatedLink.lastSyncedSignature = stateSignature(accepted);
    updatedLink.syncBaseline = stateBaseline(accepted, this.#canonical(actor, state));
    if (link.unconfirmedState) updatedLink.unconfirmedState = null;
    try {
      await actor.update({ [`flags.${MODULE_ID}.siteCharacter`]: updatedLink }, { rebreyaSiteSync: true });
      const saved = this.getLink(actor);
      if (saved?.id !== link.id || saved.lastStateHash !== stateHash || saved.unconfirmedState ||
          saved.lastSyncedSignature !== updatedLink.lastSyncedSignature || saved.syncBaseline !== updatedLink.syncBaseline) {
        throw new Error("Запись в лист отклонена.");
      }
      this.#unsavedAttempts.delete(actor);
    } catch (cause) {
      throw Object.assign(new Error("Не удалось сохранить подтверждение в листе. Повторите синхронизацию.", { cause }),
        { name: "SiteStateApplyError" });
    }
  }

  /** Reconcile both directions. An explicit choice resolves contested fields
   * only and is conditional on the site version shown to the player. */
  async pushState(actor, options = {}) {
    return this.#enqueue(actor, binding => this.#pushState(actor, binding, options), options.remote);
  }

  /** Same comparison as push, without requesting or writing anything. */
  previewConflicts(actor, remote) {
    const link = this.getLink(actor);
    return reconcileState(link?.syncBaseline, this.localStatePatch(actor), this.#canonical(actor, remote),
      null, this.#attemptFor(actor, link))?.conflicts ?? null;
  }

  async #pushState(actor, binding, { force = false, remote: knownRemote = undefined, acceptSite = false, selectedSignature }) {
    if (!actor) throw new Error("Не передан лист персонажа.");
    if (!this.canSync(actor)) throw new Error("Нет связи с сайтом: свяжите персонажа по коду с rebreya.com или войдите.");
    const link = this.getLink(actor);
    if (!link?.id && !this.getLinkToken(actor)) throw new Error("Лист не связан с персонажем сайта.");

    const remote = knownRemote ?? await this.#getRemoteState(binding);
    const remoteHash = remote?.stateHash;
    if (!remoteHash) throw new Error("Сайт не передал версию состояния. Отправка отменена.");
    const patch = this.localStatePatch(actor, { previousHash: link?.lastStateHash ?? "" });
    if (selectedSignature != null && selectedSignature !== stateSignature(patch)) {
      return { ok: false, conflict: true, remote, remoteHash, conflicts: this.previewConflicts(actor, remote) ?? [] };
    }
    const siteState = this.#canonical(actor, remote);
    const plan = reconcileState(link?.syncBaseline, patch, siteState, acceptSite ? "remote" : force ? "local" : null,
      this.#attemptFor(actor, link));
    // No accepted source version (e.g. an interrupted first import) means
    // neither client can know whose values are newer. Require explicit choice.
    if (plan?.conflicts.length || (!plan && !force && !acceptSite &&
        (!link?.lastStateHash || detectStateConflict(remoteHash, link.lastStateHash)))) {
      return { ok: false, conflict: true, remote, remoteHash, conflicts: plan?.conflicts ?? [] };
    }

    const outgoing = plan ? plan.push : acceptSite ? {} : patch;
    const incoming = plan ? plan.pull : acceptSite ? siteState : {};
    let result = remote;
    try {
      // Even an explicit choice is valid only for the state shown in the dialog.
      if (Object.keys(outgoing).length) {
        result = await this.#patchRemoteState(binding, {
          ...outgoing, clientSync: patch.clientSync, expectedStateHash: remoteHash,
        });
        if (!result?.stateHash) throw new Error("Сайт не подтвердил версию сохранённого состояния.");
      } else if (knownRemote) {
        const latest = await this.#getRemoteState(binding);
        if (latest?.stateHash !== remoteHash) {
          if (!latest?.stateHash) throw new Error("Сайт не подтвердил версию состояния.");
          return { ok: false, conflict: true, remote: latest, remoteHash: latest.stateHash };
        }
      }
    } catch (error) {
      if (error?.status !== 409) {
        if (plan && Object.keys(outgoing).length && (!error?.status || error.status >= 500)) {
          await this.#preserveAttempt(binding, patch, outgoing);
        }
        throw error;
      }
      const latest = error.state?.stateHash ? this.#remember(binding, error.state) : await this.#getRemoteState(binding);
      if (!latest?.stateHash) throw error;
      return { ok: false, conflict: true, remote: latest, remoteHash: latest.stateHash };
    }
    const newHash = result?.stateHash;
    if (!newHash) throw new Error("Сайт не подтвердил версию сохранённого состояния.");
    this.#check(actor, binding);
    if (outgoing.currentHp != null && result.currentHp != null && result.currentHp !== outgoing.currentHp) {
      incoming.currentHp = result.currentHp; // server clamp
    }
    let confirmed = false;
    try {
      if (Object.keys(incoming).length) {
        if (stateSignature(patch) !== this.localSignature(actor)) {
          // Reconcile on the next pass instead of applying over an intervening edit.
          return { ok: false, conflict: true, remote: result, remoteHash: newHash };
        }
        const applied = await this.#applySiteState(actor, binding, incoming, { fullState: result });
        confirmed = true;
        return { ...applied, conflict: false, stateHash: newHash };
      }
      // A hit during the request is still a pending edit, not part of this ACK.
      await this.#acknowledge(actor, result, {}, patch);
      confirmed = true;
      return { ok: true, conflict: false, stateHash: newHash };
    } finally {
      // The server may have saved a hit that the player already undid.
      if (!confirmed && plan && Object.keys(outgoing).length) await this.#preserveAttempt(binding, patch, outgoing);
    }
  }

  /**
   * «Принять сайт» (ТЗ §9.3) and auto-pull: bring the site's in-play state into
   * the Actor — hp, death saves, inspiration, exhaustion, currency, spent spell
   * slots, spent hit dice and conditions (mapped statuses are added AND
   * removed; site-only conditions are remembered so pushes keep them) — then
   * acknowledge that state hash so a subsequent push is conflict-free.
   * @returns {Promise<{ok:boolean, warnings:string[]}>}
   */
  async applySiteState(actor, remoteState = null, { fullState = null } = {}) {
    return this.#enqueue(actor, binding => this.#applySiteState(actor, binding, remoteState, { fullState }), remoteState);
  }

  async #applySiteState(actor, binding, remoteState = null, { fullState = null } = {}) {
    if (!actor) throw new Error("Не передан лист персонажа.");
    this.#checkSource(actor);
    const link = this.getLink(actor);
    const opening = this.localStatePatch(actor);
    const signature = stateSignature(opening);
    let state = remoteState;
    if (!state) {
      if (!link?.id && !this.getLinkToken(actor)) throw new Error("Лист не связан с персонажем сайта.");
      state = await this.#getRemoteState(binding);
    }
    if (!state) throw new Error("Не удалось получить состояние с сайта.");
    if (!(fullState ?? state).stateHash) throw new Error("Сайт не передал версию состояния. Лист не изменён.");
    if (signature !== this.localSignature(actor) || (remoteState && !fullState && binding.seenLocal &&
        (signature !== binding.seenLocal || link?.lastStateHash !== binding.seenHash))) {
      throw new Error("Лист изменился во время загрузки. Повторите синхронизацию.");
    }
    const opts = { rebreyaSiteSync: true };

    const update = buildActorStateUpdate(state);
    // Spell slots: state.usedSlots is spent-count per level; value = max − used.
    // Infer a legacy warlock pool only from a complete map. Reconciliation
    // already normalized it; an ordinary leaf alone omits unchanged pact: 0.
    const slots = buildSlotValueUpdate(actor.system?.spells ?? {}, state.usedSlots, {
      inferPact: !fullState && this.#classItems(actor).length <= 1,
    });
    if (Object.keys(slots).length) {
      update.system = update.system ?? {};
      update.system.spells = slots;
    }
    const applied = buildStatePatch(update.system);
    const accepted = { ...opening, ...applied };
    if (applied.currency) accepted.currency = { ...opening.currency, ...applied.currency };
    if (Object.keys(slots).length) accepted.usedSlots = { ...opening.usedSlots };
    for (const [key, { value }] of Object.entries(slots)) {
      accepted.usedSlots[key.replace(/^spell/u, "")] = Number(actor.system.spells[key].max) - value;
    }
    const statuses = new Set(actor.statuses ?? []);
    const classes = this.#classItems(actor).map(c => ({ _id: c.id, system: { levels: c.system.levels,
      hd: { denomination: c.system.hd?.denomination, spent: c.system.hd?.spent ?? 0 } } }));
    if (Object.keys(update.system).length) {
      await actor.update(update, opts);
      // Hooks can veto a write without throwing. Compare only requested changes:
      // a third value entered during the await is a pending local edit, not a veto.
      const actual = this.localStatePatch(actor);
      const labels = {
        currentHp: "текущие хиты", maxHp: "максимум хитов", tempHp: "временные хиты",
        deathSaves: "спасброски от смерти", inspiration: "вдохновение", exhaustion: "истощение",
        usedSlots: "ячейки заклинаний", currency: "монеты",
      };
      for (const [key, label] of Object.entries(labels)) {
        const target = accepted[key];
        const unchanged = (before, requested, live) => before !== requested && before === live;
        const vetoed = target && typeof target === "object"
          ? Object.keys(target).some(k => unchanged(opening[key]?.[k], target[k], actual[key]?.[k]))
          : unchanged(opening[key], target, actual[key]);
        if (vetoed) {
          throw Object.assign(new Error(`Не удалось изменить ${label}. Синхронизация не завершена.`), { name: "SiteStateApplyError" });
        }
      }
    }
    this.#check(actor, binding);

    // Keep an existing per-class allocation when the site only reports a total.
    const warnings = [];
    if (state.usedHitDice != null) {
      const hdUpdates = distributeSpentHitDice(classes, state.usedHitDice);
      if (hdUpdates.length) {
        const live = this.#classItems(actor);
        const prior = new Map(live.map(cls => [cls.id, cls.system.hd?.spent ?? 0]));
        for (const change of hdUpdates) {
          const item = classes.find(c => c._id === change._id);
          const current = live.find(c => c.id === change._id);
          if (!current || current.system.levels !== item.system.levels ||
              current.system.hd?.denomination !== item.system.hd.denomination ||
              prior.get(change._id) !== item.system.hd.spent) {
            throw new Error("Кости хитов изменились во время загрузки. Повторите синхронизацию.");
          }
          item.system.hd.spent = change["system.hd.spent"];
        }
        await actor.updateEmbeddedDocuments("Item", hdUpdates, opts);
        const saved = this.#classItems(actor);
        if (hdUpdates.some(change => {
          const current = saved.find(cls => cls.id === change._id);
          return !current || (current.system.hd?.spent ?? 0) === prior.get(change._id);
        })) {
          throw Object.assign(new Error("Не удалось изменить потраченные кости хитов. Синхронизация не завершена."),
            { name: "SiteStateApplyError" });
        }
        accepted.usedHitDice = spentHitDice(classes);
      }
    }

    // Conditions: mapped statuses follow the site; unknown ones are only added.
    // A site condition Foundry has no status effect for is remembered on the
    // link so the next push sends it back instead of dropping it.
    let extraConditions = link?.extraConditions ?? [];
    if (Array.isArray(state.conditions)) {
      const statusIds = new Set((globalThis.CONFIG?.statusEffects ?? []).map((e) => e?.id).filter(Boolean));
      const exists = (id) => !statusIds.size || statusIds.has(id);
      extraConditions = fromSiteConditions(state.conditions).filter((id) => !exists(id));
      const { add, remove } = diffStatuses(statuses, state.conditions);
      for (const id of [...remove, ...add.filter(exists)]) {
        this.#check(actor, binding);
        const active = add.includes(id);
        try {
          await actor.toggleStatusEffect(id, { active });
          // A hook can veto a change without throwing. Check just this effect:
          // other statuses may have been added by the player during the await.
          if (new Set(actor.statuses).has(id) !== active) throw new Error("Состояние не изменилось.");
          if (active) statuses.add(id);
          else statuses.delete(id);
        } catch (cause) {
          const label = CONDITION_LABELS[toSiteConditions([id])[0]] ?? id;
          const message = `Не удалось ${active ? "применить" : "снять"} состояние «${label}». Синхронизация не завершена.`;
          throw Object.assign(new Error(message, { cause }), { name: "SiteStateApplyError" });
        }
      }
      accepted.conditions = [...new Set([...toSiteConditions(statuses), ...extraConditions])].sort();
    }

    this.#check(actor, binding);
    await this.#acknowledge(actor, fullState ?? state, { extraConditions }, accepted);
    return { ok: true, warnings };
  }

  async #embedSpells(actor, character, warnings, ensureCurrent) {
    const refs = character?.data?.spells;
    if (!Array.isArray(refs) || character.id == null) return 0;
    const existing = actor.items.filter(i => i.type === "spell");
    // A compendium flag alone is insufficient proof of ownership: a player
    // can drag the same spell into the sheet. Keep unmarked legacy copies.
    const managedIds = new Set(existing.filter(i => i.getFlag(MODULE_ID, "siteSpell") === character.id).map(i => i.id));
    const remove = async items => {
      ensureCurrent();
      const ids = new Set(items.filter(i => managedIds.has(i.id) && i.getFlag(MODULE_ID, "siteSpell") === character.id).map(i => i.id));
      if (!ids.size) return;
      await actor.deleteEmbeddedDocuments("Item", [...ids], { rebreyaSiteSync: true });
      if (actor.items.some(i => ids.has(i.id))) warnings.push("Не удалось удалить все прежние заклинания. Проверьте их в листе.");
    };
    if (!refs.length) {
      await remove(existing);
      return 0;
    }

    const pack = game.packs.get(SPELLS_PACK_ID);
    if (!pack) throw new Error("Сначала синхронизируйте компендиум заклинаний rebreya.com.");
    const index = await pack.getIndex({ fields: ["flags"] });
    const byId = new Map(), bySlug = new Map(), byName = new Map();
    for (const entry of index) {
      const site = entry.flags?.[MODULE_ID]?.site;
      if (!site) continue;
      if (site.id != null) byId.set(String(site.id), entry._id);
      if (site.slug) {
        bySlug.set(site.slug, entry._id);
        const key = stripPrefix(site.slug);
        byName.set(key, byName.has(key) ? null : entry._id);
      }
    }
    const resolve = ref => {
      const id = typeof ref === "object" ? ref?.id : /^\d+$/u.test(String(ref)) ? ref : null;
      const slug = typeof ref === "object" ? ref?.slug : typeof ref === "string" ? ref : null;
      return (id != null && byId.get(String(id))) || (slug && (bySlug.get(slug) ?? byName.get(stripPrefix(slug))));
    };
    const fromItem = item => resolve(item.getFlag(MODULE_ID, "site"));
    const present = new Set(existing.map(fromItem).filter(Boolean));
    const wanted = new Set();
    const missing = [];
    const docs = [];
    for (const ref of refs) {
      const id = resolve(ref);
      if (!id) {
        missing.push(ref?.name || ref?.slug || ref?.id || String(ref));
        continue;
      }
      if (wanted.has(id)) continue;
      wanted.add(id);
      if (present.has(id)) continue;
      const doc = await pack.getDocument(id);
      if (!doc) { missing.push(id); continue; }
      const data = doc.toObject();
      delete data._id;
      data.flags ??= {};
      data.flags[MODULE_ID] ??= {};
      data.flags[MODULE_ID].siteSpell = character.id;
      if (Number(data.system?.level) > 0) data.system.prepared = 1;
      docs.push(data);
    }
    // Never delete before a successful, complete resolution and creation.
    ensureCurrent();
    const current = new Set(actor.items.filter(i => i.type === "spell").map(i => i.id));
    if (current.size !== existing.length || existing.some(i => !current.has(i.id))) {
      warnings.push("Список заклинаний в листе изменился во время загрузки. Проверьте его и повторите обновление.");
      return 0;
    }
    const added = docs.length ? await actor.createEmbeddedDocuments("Item", docs, { rebreyaSiteSync: true }) : [];
    if (missing.length || added?.length !== docs.length) {
      warnings.push(`Список заклинаний перенесён не полностью. Прежние заклинания сохранены.${missing.length ? " Не найдены: " + missing.slice(0, 10).join(", ") + "." : ""}`);
    } else {
      await remove(actor.items.filter(i => i.type === "spell" && !wanted.has(fromItem(i))));
    }
    return added?.length ?? 0;
  }
}
