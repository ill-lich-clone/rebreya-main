import { MODULE_ID } from "../constants.js";
import { getActiveGm } from "../infrastructure/foundry/active-gm.js";
import { GROUPED_COMBAT_FLAG } from "./turn-group-rules.js?v=1.5.87";
import { grapplePlacementDistanceFeet, tokenFootprint } from "./grapple-geometry.js";

export const BAIT_AND_SWITCH = "подмена";
export const MANEUVERING_ATTACK = "атака с маневром";
export const INTERCEPTION_MANEUVERS = new Set([BAIT_AND_SWITCH, MANEUVERING_ATTACK, "провоцирующая атака"]);

const MOVEMENT_OPTIONS = {
  pan: false,
  [MODULE_ID]: { fighterManeuver: true, provokeOpportunityAttacks: false }
};
const SWAP_MOVEMENT_ACTION = "rebreyaBaitAndSwitch";

export function registerFighterMovementAction(config = globalThis.CONFIG) {
  const actions = config?.Token?.movement?.actions;
  if (!actions) return false;
  actions[SWAP_MOVEMENT_ACTION] ??= {
    label: "Подмена",
    icon: "fa-solid fa-right-left",
    teleport: true,
    measure: true,
    terrainAction: "walk",
    canSelect: false,
    getCostFunction: () => (cost) => Math.max(5, cost)
  };
  return true;
}

function values(collection) {
  return collection?.contents ?? Array.from(collection?.values?.() ?? []);
}

function tokenDocument(token) {
  return token?.document ?? token;
}

function actorMatches(left, right) {
  return Boolean(left && right && (left === right || (left.uuid && left.uuid === right.uuid)));
}

function position(token) {
  return { x: token.x, y: token.y, elevation: token.elevation ?? 0 };
}

function incapacitated(actor) {
  return !actor || actor.statuses?.has?.("incapacitated")
    || globalThis.MidiQOL?.checkIncapacitated?.(actor)
    || (typeof actor.system?.attributes?.hp?.value === "number" && actor.system.attributes.hp.value <= 0);
}

function groupedActorTurn(combat, source) {
  const grouped = combat?.getFlag?.(MODULE_ID, GROUPED_COMBAT_FLAG) ?? combat?.flags?.[MODULE_ID]?.[GROUPED_COMBAT_FLAG];
  if (grouped?.mode === "active" && globalThis.game?.rebreyaMain?.groupedCombatService?.groupedEnabled !== false) {
    const active = grouped.executionPosition ?? grouped.current;
    const ids = grouped.groups?.find((group) => group.id === active?.groupId)?.memberIds ?? [];
    return combat.turns?.some((member) => ids.includes(member.id) && member.tokenId === source.id) === true;
  }
  return combat.combatant?.tokenId === source.id || combat.combatant?.token?.uuid === source.uuid;
}

function combatFor(source) {
  return source.combatant?.parent ?? (
    (globalThis.game?.combat?.scene?.id ?? globalThis.game?.combat?.scene) === source.parent?.id
      ? globalThis.game.combat : null
  );
}

function sameScenePair(source, ally) {
  return Boolean(source?.parent && source.parent === ally?.parent && source.id !== ally.id
    && !actorMatches(source.actor, ally.actor) && !incapacitated(source.actor) && !incapacitated(ally.actor));
}

function friendly(source, ally) {
  return source.disposition === ally.disposition
    || (source.actor?.hasPlayerOwner && ally.actor?.hasPlayerOwner);
}

function canPerceive(source, ally) {
  const blinded = ally.actor.statuses?.has?.("blinded");
  const deafened = ally.actor.statuses?.has?.("deafened");
  const center = source.getCenterPoint?.();
  if (!blinded && (!center || ally.object?.checkCollision?.(center, { type: "sight", mode: "any" }) !== true)) return true;
  if (deafened) return false;
  const origin = ally.getCenterPoint?.();
  if (!origin || !center) return true;
  const options = { type: "sound", mode: "any", level: globalThis.canvas?.level?.id };
  return !globalThis.CONFIG?.Canvas?.polygonBackends?.sound?.testCollision(origin, center, options)
    && !ally.parent.testSurfaceCollision?.(origin, center, options);
}

function speed(token) {
  const movement = token.actor.system?.attributes?.movement;
  const action = token.movementAction === "blink" || token.movementAction === "displace" ? "walk" : token.movementAction;
  const value = movement?.speeds?.[action ?? "walk"] ?? movement?.[action ?? "walk"];
  return Math.max(0, Number(value) || 0);
}

function occupied(token, point, ignored, grid) {
  const rect = tokenFootprint(token, point);
  return values(token.parent.tokens).some((other) => {
    if (ignored.has(other.id) || (other.elevation ?? 0) !== (point.elevation ?? 0)) return false;
    const bounds = tokenFootprint(other);
    return rect.x < bounds.x + bounds.width * grid.size && rect.x + rect.width * grid.size > bounds.x
      && rect.y < bounds.y + bounds.height * grid.size && rect.y + rect.height * grid.size > bounds.y;
  });
}

function destinationAllowed(token, point, ignored) {
  const grid = token.parent.grid;
  const rect = token.parent.dimensions?.sceneRect;
  if (!grid?.size || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
  const bounds = tokenFootprint(token, point);
  if (rect && (bounds.x < rect.x || bounds.y < rect.y || bounds.x + bounds.width * grid.size > rect.x + rect.width
    || bounds.y + bounds.height * grid.size > rect.y + rect.height)) return false;
  const center = token.getCenterPoint?.(point);
  if (!center || typeof token.object?.checkCollision !== "function"
    || token.object.checkCollision(center, { type: "move", mode: "any" })) return false;
  return !occupied(token, point, ignored, grid);
}

function displacementCost(token, point) {
  const path = [position(token), { ...point, action: "walk" }];
  const measurement = token.object?.measureMovementPath?.(path, { preview: true }) ?? token.measureMovementPath?.(path);
  return measurement?.cost ?? Infinity;
}

function swapDestinations(source, ally) {
  if (!sameScenePair(source, ally)) return null;
  const combat = combatFor(source);
  if (combat?.started && !groupedActorTurn(combat, source)) return null;
  const grid = source.parent.grid;
  if (!grid?.size || !grid.distance
    || grapplePlacementDistanceFeet(source, ally, position(ally), grid) > 5
    || Math.abs((source.elevation ?? 0) - (ally.elevation ?? 0)) > 5) return null;
  const ignored = new Set([source.id, ally.id]);
  const destination = (from, to) => {
    const target = tokenFootprint(to);
    const own = tokenFootprint(from);
    return {
      x: Math.round(target.x + ((target.width - own.width) * grid.size) / 2),
      y: Math.round(target.y + ((target.height - own.height) * grid.size) / 2),
      elevation: to.elevation ?? 0
    };
  };
  const sourceDestination = destination(source, ally);
  const allyDestination = destination(ally, source);
  const used = (source.movementHistory ?? []).reduce((sum, entry) => sum + (Number(entry.cost) || 0), 0);
  const cost = displacementCost(source, sourceDestination);
  if (speed(source) - used < Math.max(5, cost)
    || !destinationAllowed(source, sourceDestination, ignored) || !destinationAllowed(ally, allyDestination, ignored)) return null;
  return { sourceDestination, allyDestination, cost };
}

function reactionDestination(source, ally, destination) {
  return sameScenePair(source, ally) && friendly(source, ally) && canPerceive(source, ally)
    && (destination.x !== ally.x || destination.y !== ally.y)
    && destinationAllowed(ally, destination, new Set([ally.id]))
    && displacementCost(ally, destination) <= speed(ally) / 2;
}

function ownerIds(actor) {
  return values(globalThis.game?.users).filter((user) => !user.isGM && actor.testUserPermission?.(user, "OWNER"))
    .map((user) => user.id);
}

export function resolveFighterSourceToken(actor, message, scene = globalThis.canvas?.scene) {
  if (!scene || (message?.speaker?.scene && message.speaker.scene !== scene.id)) return null;
  const spoken = scene.tokens?.get?.(message?.speaker?.token);
  if (actorMatches(spoken?.actor, actor)) return spoken;
  const source = tokenDocument(actor.token);
  if (source?.parent === scene && actorMatches(source.actor, actor)) return source;
  const controlled = values(globalThis.canvas?.tokens?.controlled).map(tokenDocument)
    .filter((token) => token.parent === scene && actorMatches(token.actor, actor));
  if (controlled.length === 1) return controlled[0];
  const candidates = values(scene.tokens).filter((token) => actorMatches(token.actor, actor));
  return candidates.length === 1 ? candidates[0] : null;
}

export function canPrepareBaitAndSwitch(source, ally) {
  return Boolean(swapDestinations(source, tokenDocument(ally)));
}

async function restorePosition(token, origin, id) {
  if (token.x === origin.x && token.y === origin.y && (token.elevation ?? 0) === origin.elevation) return;
  const last = token.movementHistory?.at(-1);
  if (last?.movementId === id && typeof token.undoMovement === "function") {
    await token.undoMovement(id);
    return;
  }
  await token.move({ ...origin, action: "displace" }, MOVEMENT_OPTIONS);
}

export class FighterMovementManeuvers {
  constructor(moduleApi) {
    this.moduleApi = moduleApi;
  }

  async chooseSwapRecipient(source, ally) {
    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    return DialogV2?.wait({
      window: { title: "Подмена · бонус к КД" },
      content: "<p>Кто получит бонус к КД при обмене местами?</p>",
      buttons: [
        { action: "fighter", label: source.actor.name },
        { action: "ally", label: ally.actor.name }
      ]
    });
  }

  async chooseAllyMovement(source, preferred) {
    const candidates = values(source.parent.tokens).filter((token) => sameScenePair(source, token)
      && friendly(source, token) && canPerceive(source, token) && speed(token) > 0
      && this.moduleApi.combatAttackService?.canUseReaction(token.actor)?.canUse === true);
    if (!candidates.length) return null;
    let ally = candidates.find((token) => token === tokenDocument(preferred));
    if (!ally) {
      const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
      const id = await DialogV2?.wait({
        window: { title: "Атака с манёвром · выбрать союзника" },
        content: "<p>Кому предложить перемещение реакцией?</p>",
        buttons: candidates.map((token) => ({ action: token.id, label: token.name ?? token.actor.name }))
      });
      ally = candidates.find((token) => token.id === id);
    }
    if (!ally) return null;
    let point;
    try {
      point = await this.moduleApi.grapplePlacementPreview?.choose({
        sourceToken: ally, targetToken: ally, reachFeet: speed(ally) / 2
      });
    } catch (error) {
      if (!error.code) throw error;
      globalThis.ui?.notifications?.warn("Атака с манёвром: до выбранной точки нельзя дойти в пределах половины скорости.");
      return null;
    }
    if (!point || point.cancelled) return null;
    if (!reactionDestination(source, ally, { ...position(ally), ...point })) {
      globalThis.ui?.notifications?.warn("Атака с манёвром: до выбранной точки нельзя дойти в пределах половины скорости.");
      return null;
    }
    return { ally, destination: { x: Math.round(point.x), y: Math.round(point.y) } };
  }

  async #ask(source, ally, reaction, destination) {
    const gm = getActiveGm(globalThis.game);
    const owners = ownerIds(ally.actor);
    const body = reaction
      ? `${source.actor.name} предлагает переместиться реакцией на ${displacementCost(ally, destination)} фт. без провоцирования атак.`
      : `${source.actor.name} предлагает поменяться местами без провоцирования атак. Согласны?`;
    const response = await this.moduleApi.reactionQueueService?.promptDecision({
      candidate: { actorUuid: ally.actor.uuid, tokenUuid: ally.uuid, ownerUserIds: owners },
      forUserId: owners.length ? "" : gm?.id ?? globalThis.game?.user?.id,
      prompt: {
        title: reaction ? "Атака с манёвром" : "Подмена",
        body, acceptLabel: reaction ? "Переместиться реакцией" : "Согласиться", declineLabel: "Отказаться"
      }
    });
    return response?.accepted === true;
  }

  async swap({ source, ally, recipient, useId, pay, refund, roll }) {
    if (!swapDestinations(source, ally) || !await this.#ask(source, ally, false)) return false;
    if (!swapDestinations(source, ally)) return false;
    const rollResult = await roll();
    const bonus = Number(rollResult.total);
    const plan = swapDestinations(source, ally);
    if (!plan || !Number.isFinite(bonus) || bonus < 1 || !await pay()) return false;
    const bonusActor = recipient === "ally" ? ally.actor : source.actor;
    const sourceOrigin = position(source);
    const allyOrigin = position(ally);
    const movementId = useId;
    let created = [];
    try {
      const result = await source.parent.moveTokens({
        [source.id]: { id: movementId, destination: { ...plan.sourceDestination, action: SWAP_MOVEMENT_ACTION },
          constrainOptions: { ignoreTokens: true } },
        [ally.id]: { id: movementId, destination: { ...plan.allyDestination, action: "displace" },
          constrainOptions: { ignoreTokens: true } }
      }, MOVEMENT_OPTIONS);
      if (!result[source.id] || !result[ally.id]) return false;
      const combat = combatFor(source);
      const armorClass = Number.isFinite(bonusActor.system?.attributes?.ac?.override)
        ? { system: { changes: [{ key: "system.attributes.ac.value", type: "add", phase: "final", value: bonus, priority: 20 }] } }
        : { changes: [{ key: "system.attributes.ac.bonus", mode: globalThis.CONST?.ACTIVE_EFFECT_MODES?.ADD ?? 2, value: String(bonus), priority: 20 }] };
      created = await bonusActor.createEmbeddedDocuments("ActiveEffect", [{
        name: "Подмена · КД",
        ...armorClass,
        duration: combat?.started ? { rounds: 1, startRound: combat.round, startTurn: combat.turn } : { seconds: 6 },
        origin: source.actor.uuid,
        flags: { dae: { specialDuration: ["turnStartSource"] }, [MODULE_ID]: { fighterAutomation: {
          kind: "maneuverStatus", expires: "sourceTurnStart", sourceActorUuid: source.actor.uuid
        } } }
      }]);
      if (!created?.length) return false;
    } finally {
      if (!created?.length) {
        try { await Promise.all([restorePosition(source, sourceOrigin, movementId), restorePosition(ally, allyOrigin, movementId)]); }
        finally { await refund(); }
      }
    }
    await rollResult.toMessage?.({
      speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: source.actor }),
      flavor: `Подмена · +${bonus} КД · ${bonusActor.name}`
    });
    return true;
  }

  async moveAlly({ source, ally, destination, useId }) {
    const next = { ...position(ally), ...destination };
    const origin = position(ally);
    const reactions = this.moduleApi.combatAttackService;
    if (!reactionDestination(source, ally, next) || !reactions?.canUseReaction(ally.actor)?.canUse
      || !await this.#ask(source, ally, true, next)) return false;
    if (ally.x !== origin.x || ally.y !== origin.y || (ally.elevation ?? 0) !== origin.elevation
      || !reactionDestination(source, ally, next) || !reactions.canUseReaction(ally.actor)?.canUse) return false;
    let spent = false;
    try {
      const moved = await ally.move({ ...next, action: "displace" }, { ...MOVEMENT_OPTIONS, id: useId });
      if (!moved) return false;
      const receipt = await reactions.consumeReaction(ally.actor, {
        reactionType: "fighter-maneuvering-attack", idempotencyKey: `fighter-movement:${useId}`
      });
      spent = receipt?.consumed === true && receipt.replayed !== true;
      return spent;
    } finally {
      if (!spent) await restorePosition(ally, origin, useId);
    }
  }
}
