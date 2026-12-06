import { keyedMutationScheduling } from "../application/socket-command-scheduling.js?v=1.5.3";
import { MODULE_ID } from "../constants.js";
import { classCombatCardOwned } from "../infrastructure/foundry/class-combat-command.js?v=1.6.23";
import { cardHitEvidence, usageCardData } from "../integrations/midi-usage-card.js?v=1.5.61";

const ELIAS_ACTOR_ID = "pLn6MiUs5iDijh5E";
const COMMAND = "combat.elias.concentration";
const EFFECT_FLAG = "eliasConcentration";
const BONUS_PART = "@rebreyaEliasConcentration";
const tokenDocument = token => token?.document ?? token;
const isElias = (actor, token) => (token?.actorId ?? actor?.id) === ELIAS_ACTOR_ID;
const enemies = (source, target) => source?.disposition * target?.disposition < 0;
const activePenalty = actor => Array.from(actor?.effects?.values?.() ?? []).some(effect =>
  effect.flags?.[MODULE_ID]?.[EFFECT_FLAG] === true && !effect.disabled && !effect.isSuppressed && !effect.duration?.expired);

async function concentrationHit(payload, {
  game = globalThis.game, sender, resolve = globalThis.fromUuid, now = Date.now()
} = {}) {
  const card = game?.messages?.get(payload.attackId);
  const usage = usageCardData(card);
  if (!usage || !classCombatCardOwned(card, sender, now) || !cardHitEvidence(card, payload.targetTokenUuid)) return null;
  const scene = game?.scenes?.get(card.speaker?.scene);
  const source = scene?.tokens?.get(card.speaker?.token);
  if (!source || !isElias(source.actor, source) || !source.actor?.testUserPermission?.(sender, "OWNER")) return null;

  const target = await resolve?.(payload.targetTokenUuid);
  if (!target?.actor || target.actor.uuid === source.actor.uuid || target.parent !== scene
    || scene.tokens.get(target.id) !== target || !enemies(source, target) || !target.combatant?.combat?.started) return null;

  const item = card.getAssociatedItem?.() ?? await resolve?.(usage.item?.uuid ?? usage.use?.item);
  const activity = card.getAssociatedActivity?.() ?? (usage.activity?.uuid ? await resolve?.(usage.activity.uuid) : usage.activity);
  if (item?.actor?.uuid !== source.actor.uuid || activity?.type !== "attack") return null;
  if (activity?.item && activity.item.uuid !== item.uuid) return null;
  return { item, actor: target.actor };
}

export function registerEliasConcentrationCommand(bus) {
  bus.register(COMMAND, {
    validate: payload => Boolean(payload && Object.keys(payload).length === 2
      && typeof payload.attackId === "string" && /^[\w-]{1,64}$/u.test(payload.attackId)
      && typeof payload.targetTokenUuid === "string" && /^Scene\.[\w-]{1,64}\.Token\.[\w-]{1,64}$/u.test(payload.targetTokenUuid)),
    authorize: async (payload, context) => Boolean(await concentrationHit(payload, context)),
    scheduling: keyedMutationScheduling(payload => {
      const actor = globalThis.fromUuidSync?.(payload.targetTokenUuid)?.actor;
      return ["document:" + payload.targetTokenUuid, ...(actor?.uuid ? ["actor:" + actor.uuid] : [])];
    }),
    async execute(payload, context) {
      const hit = await concentrationHit(payload, context);
      if (!hit) return { applied: false };
      if (!activePenalty(hit.actor)) {
        await hit.actor.createEmbeddedDocuments("ActiveEffect", [{
          name: "Элиан — штраф к концентрации",
          img: "icons/svg/downgrade.svg",
          type: "base",
          origin: hit.item.uuid,
          transfer: false,
          duration: { value: null, expiry: "targetStart" },
          flags: { [MODULE_ID]: { [EFFECT_FLAG]: true } }
        }]);
      }
      return { applied: true };
    }
  });
}

export function applyEliasConcentrationPenalty(config) {
  if (config?.isConcentration !== true || config.ability !== "con"
    || config.subject?.inCombat === false || !activePenalty(config.subject)) return;
  for (const roll of config.rolls ?? []) {
    roll.parts ??= [];
    if (roll.parts.includes(BONUS_PART)) continue;
    roll.parts.push(BONUS_PART);
    (roll.data ??= {}).rebreyaEliasConcentration = -1;
  }
}

export function registerEliasConcentrationHooks(bus, { hooks = globalThis.Hooks, game = globalThis.game } = {}) {
  const handled = new WeakMap();
  async function applyWorkflowHits(workflow, targetOnly) {
    const source = tokenDocument(workflow?.token);
    if (!isElias(workflow?.actor, source) || workflow.aborted || !workflow.attackRoll
      || workflow.activity?.type !== "attack") return;
    const card = workflow.chatCard;
    if (!card?.id || (card.author?.id ?? card.user?.id ?? card.user) !== game?.user?.id) return;

    const workflowTargets = [...(workflow.hitTargets ?? []), ...(workflow.hitTargetsEC ?? [])].map(tokenDocument);
    const hitTargets = new Set(workflowTargets.filter(token => token?.uuid && enemies(source, token)
      && token.combatant?.combat?.started && (!targetOnly || token.uuid === tokenDocument(targetOnly)?.uuid)));
    if (!hitTargets.size) return;
    if ([...hitTargets].some(token => !cardHitEvidence(card, token.uuid))) {
      await workflow.performThrottledUpdate?.(card, {}, true);
    }
    const submitted = handled.get(workflow) ?? new Set();
    handled.set(workflow, submitted);
    for (const token of hitTargets) {
      if (submitted.has(token.uuid) || !cardHitEvidence(game?.messages?.get(card.id) ?? card, token.uuid)) continue;
      submitted.add(token.uuid);
      try {
        const result = await bus.request(COMMAND, { attackId: card.id, targetTokenUuid: token.uuid },
          { requestId: card.id + ":" + token.uuid });
        if (result?.applied === false) submitted.delete(token.uuid);
      }
      catch (error) {
        submitted.delete(token.uuid);
        console.error(MODULE_ID + " | Не удалось наложить штраф Элиана к концентрации.", error);
      }
    }
  }
  hooks.on("midi-qol.AttackRollComplete", workflow => applyWorkflowHits(workflow));
  hooks.on("midi-qol.preTargetDamageApplication", (token, { workflow } = {}) => applyWorkflowHits(workflow, token));
  hooks.on("dnd5e.preRollSavingThrow", applyEliasConcentrationPenalty);
}
