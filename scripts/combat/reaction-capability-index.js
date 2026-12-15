import { activeEffectChanges } from "../shared/active-effect-changes.js?v=1.6.3";
import { MODULE_ID } from "../constants.js";

function isPassiveDurationChange(effect, changed) {
  if (!effect || !changed) return false;
  let duration = false;
  for (const key of Object.keys(changed)) {
    if (key === "_id" || key === "_stats") continue;
    if (key !== "duration" && !key.startsWith("duration.")) return false;
    duration = true;
  }
  return duration && !effect.statuses?.size && !effect.statuses?.length
    && !effect.flags?.core?.statusId && !effect.flags?.[MODULE_ID]?.runeKnight?.propheticState
    && !activeEffectChanges(effect).length;
}

function collectionValues(collection) {
  if (Array.isArray(collection)) {
    return collection;
  }
  if (Array.isArray(collection?.contents)) {
    return collection.contents;
  }
  if (typeof collection?.values === "function") {
    return Array.from(collection.values());
  }
  return [];
}

function cleanString(value) {
  return String(value ?? "").trim();
}

function normalizeCandidate(kind, providerId, candidate = {}) {
  return {
    kind,
    providerId,
    actorUuid: cleanString(candidate.actorUuid),
    tokenUuid: cleanString(candidate.tokenUuid),
    itemUuid: cleanString(candidate.itemUuid),
    activityId: cleanString(candidate.activityId),
    ownerUserIds: Array.from(new Set(collectionValues(candidate.ownerUserIds)
      .map(cleanString)
      .filter(Boolean)))
  };
}

function candidateKey(candidate) {
  return [
    candidate.providerId,
    candidate.actorUuid,
    candidate.tokenUuid,
    candidate.itemUuid,
    candidate.activityId
  ].join("|");
}

export class ReactionCapabilityIndex {
  constructor({ sceneProvider = () => globalThis.canvas?.scene ?? null } = {}) {
    this._sceneProvider = sceneProvider;
    this._providers = new Map();
    this._entriesByKind = new Map();
    this._keysByActor = new Map();
    this._keysByToken = new Map();
    this._tokensByActor = new Map();
    this._actorUuidByToken = new Map();
    this._scene = null;
    this._sceneId = "";
    this._built = false;
  }

  registerProvider(kind, resolver, { providerId = kind, ownsActivity, ignoresPassiveDuration = false } = {}) {
    const normalizedKind = cleanString(kind);
    if (!normalizedKind || typeof resolver !== "function") {
      throw new TypeError("Reaction capability provider requires a kind and resolver");
    }

    this._providers.set(normalizedKind, {
      providerId: cleanString(providerId) || normalizedKind,
      ignoresPassiveDuration,
      resolver,
      ownsActivity
    });
    this._built = false;
    return this;
  }

  has(kind) {
    this._ensureBuilt();
    return (this._entriesByKind.get(cleanString(kind))?.size ?? 0) > 0;
  }

  list(kind) {
    this._ensureBuilt();
    return Array.from(this._entriesByKind.get(cleanString(kind))?.values() ?? [], (entry) => ({
      ...entry,
      ownerUserIds: [...entry.ownerUserIds]
    }));
  }

  ownsActivity(activity) {
    this._ensureBuilt();
    for (const provider of this._providers.values()) if (provider.ownsActivity?.(activity)) return true;
    const activityId = String(activity?.id ?? activity?._id ?? "");
    for (const key of this._keysByActor.get(activity?.actor?.uuid) ?? []) {
      const separator = key.indexOf("\u0000");
      const entry = this._entriesByKind.get(key.slice(0, separator))?.get(key.slice(separator + 1));
      if (entry?.itemUuid && entry.itemUuid === activity?.item?.uuid && (!entry.activityId || entry.activityId === activityId)) return true;
    }
    return false;
  }

  rebuildScene(scene = this._sceneProvider()) {
    this._entriesByKind.clear();
    this._keysByActor.clear();
    this._keysByToken.clear();
    this._tokensByActor.clear();
    this._actorUuidByToken.clear();
    this._scene = scene ?? null;
    this._sceneId = cleanString(scene?.id ?? scene?._id);

    const actorMemos = new Map();
    for (const token of collectionValues(scene?.tokens)) {
      const actor = token?.actor ?? token?.document?.actor ?? null;
      if (!actor) {
        continue;
      }
      const actorUuid = cleanString(actor.uuid ?? actor.id ?? actor._id);
      const tokenUuid = cleanString(token.uuid ?? token.document?.uuid ?? token.id ?? token._id);
      const tokens = this._tokensByActor.get(actorUuid) ?? new Map();
      tokens.set(tokenUuid, token);
      this._tokensByActor.set(actorUuid, tokens);
      this._actorUuidByToken.set(tokenUuid, actorUuid);
      if (!actorMemos.has(actor)) actorMemos.set(actor, new Map());
      this._indexActorToken(actor, token, scene, actorMemos.get(actor));
    }

    this._built = true;
    return this;
  }

  refreshActor(actor, { effect, changed } = {}) {
    if (isPassiveDurationChange(effect, changed)
      && [...this._providers.values()].every(provider => provider.ignoresPassiveDuration)) return this;
    this._ensureBuilt();
    const actorUuid = cleanString(actor?.uuid ?? actor?.id ?? actor?._id);
    if (!actorUuid) {
      return this;
    }

    this._removeActorEntries(actorUuid);
    const memo = new Map();
    for (const token of this._tokensByActor.get(actorUuid)?.values() ?? []) {
      this._indexActorToken(actor, token, this._scene, memo);
    }
    return this;
  }

  removeToken(tokenUuid) {
    this._ensureBuilt();
    const normalizedTokenUuid = cleanString(tokenUuid);
    for (const compoundKey of this._keysByToken.get(normalizedTokenUuid) ?? []) {
      const separator = compoundKey.indexOf("\u0000");
      const kind = compoundKey.slice(0, separator);
      const key = compoundKey.slice(separator + 1);
      const entries = this._entriesByKind.get(kind);
      const entry = entries?.get(key);
      entries?.delete(key);
      if (entries?.size === 0) {
        this._entriesByKind.delete(kind);
      }
      if (entry?.actorUuid) {
        this._keysByActor.get(entry.actorUuid)?.delete(compoundKey);
      }
    }
    this._keysByToken.delete(normalizedTokenUuid);

    const actorUuid = this._actorUuidByToken.get(normalizedTokenUuid);
    const tokens = this._tokensByActor.get(actorUuid);
    if (tokens) {
      tokens.delete(normalizedTokenUuid);
      if (tokens.size === 0) {
        this._tokensByActor.delete(actorUuid);
      }
    }
    this._actorUuidByToken.delete(normalizedTokenUuid);
    return this;
  }

  refreshToken(token) {
    this._ensureBuilt();
    const tokenUuid = cleanString(token?.uuid ?? token?.document?.uuid ?? token?.id ?? token?._id);
    if (!tokenUuid) {
      return this;
    }
    this.removeToken(tokenUuid);
    const actor = token?.actor ?? token?.document?.actor ?? null;
    const actorUuid = cleanString(actor?.uuid ?? actor?.id ?? actor?._id);
    if (!actor || !actorUuid) {
      return this;
    }
    const tokens = this._tokensByActor.get(actorUuid) ?? new Map();
    tokens.set(tokenUuid, token);
    this._tokensByActor.set(actorUuid, tokens);
    this._actorUuidByToken.set(tokenUuid, actorUuid);
    this._indexActorToken(actor, token, this._scene);
    return this;
  }

  removeActor(actorOrUuid) {
    this._ensureBuilt();
    const actorUuid = cleanString(actorOrUuid?.uuid ?? actorOrUuid?.id ?? actorOrUuid?._id ?? actorOrUuid);
    if (!actorUuid) {
      return this;
    }
    this._removeActorEntries(actorUuid);
    for (const tokenUuid of this._tokensByActor.get(actorUuid)?.keys() ?? []) {
      this._keysByToken.delete(tokenUuid);
      this._actorUuidByToken.delete(tokenUuid);
    }
    this._tokensByActor.delete(actorUuid);
    return this;
  }

  invalidateScene(sceneId = this._sceneId) {
    const normalizedSceneId = cleanString(sceneId);
    if (normalizedSceneId && this._sceneId && normalizedSceneId !== this._sceneId) {
      return this;
    }

    this._entriesByKind.clear();
    this._keysByActor.clear();
    this._keysByToken.clear();
    this._tokensByActor.clear();
    this._actorUuidByToken.clear();
    this._scene = null;
    this._sceneId = "";
    this._built = false;
    return this;
  }

  _indexActorToken(actor, token, scene, memo = new Map()) {
    const actorUuid = cleanString(actor?.uuid ?? actor?.id ?? actor?._id);
    const actorKeys = this._keysByActor.get(actorUuid) ?? new Set();
    for (const [kind, provider] of this._providers) {
      const resolved = collectionValues(provider.resolver({ actor, token, scene, memo }));
      if (!resolved.length) {
        continue;
      }
      const entries = this._entriesByKind.get(kind) ?? new Map();
      for (const candidate of resolved) {
        const normalized = normalizeCandidate(kind, provider.providerId, candidate);
        const key = candidateKey(normalized);
        const compoundKey = `${kind}\u0000${key}`;
        entries.set(key, normalized);
        actorKeys.add(compoundKey);
        const tokenKeys = this._keysByToken.get(normalized.tokenUuid) ?? new Set();
        tokenKeys.add(compoundKey);
        this._keysByToken.set(normalized.tokenUuid, tokenKeys);
      }
      this._entriesByKind.set(kind, entries);
    }
    this._keysByActor.set(actorUuid, actorKeys);
  }

  _removeActorEntries(actorUuid) {
    for (const compoundKey of this._keysByActor.get(actorUuid) ?? []) {
      const separator = compoundKey.indexOf("\u0000");
      const kind = compoundKey.slice(0, separator);
      const key = compoundKey.slice(separator + 1);
      const entries = this._entriesByKind.get(kind);
      const entry = entries?.get(key);
      entries?.delete(key);
      if (entries?.size === 0) {
        this._entriesByKind.delete(kind);
      }
      if (entry?.tokenUuid) {
        const tokenKeys = this._keysByToken.get(entry.tokenUuid);
        tokenKeys?.delete(compoundKey);
        if (tokenKeys?.size === 0) {
          this._keysByToken.delete(entry.tokenUuid);
        }
      }
    }
    this._keysByActor.delete(actorUuid);
  }

  _ensureBuilt() {
    if (!this._built) {
      this.rebuildScene();
    }
  }
}
