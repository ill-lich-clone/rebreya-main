import { MODULE_ID } from "../constants.js";
import { isSpellRing, prepareRingUse } from "../data/spell-storing-ring.js?v=1.6.50";
import { startSteelWind } from "./renna-steel-wind.js?v=1.6.48";
import { canUseCraftedPotion } from "../data/alchemy-crafting-rules.js?v=1.5.72";
import { hasGroupedCombatPhases } from "../integrations/grouped-combat-effects.js?v=1.5.87";
import { getActiveGm, isActiveGmClient } from "../infrastructure/foundry/active-gm.js";
import { registerGrappleHooks } from "./grapple-hooks.js?v=1.5.81";
import { expireV13ShieldAtTurnStart, normalizeAppliedShield } from "../data/shield-spell-item.js?v=1.5.102";
import { ignoreProneFireDisadvantage } from "./prone-fire.js?v=1.5.61";
import { canApplyFirearmTuning, allowMagicalFirearmTuning, startTuningForAreaFire } from "./firearm-tuning.js?v=1.5.61";
import { applyHardySpiritHealing, prepareHardySpiritUse } from "./hardy-spirit.js?v=1.6.25";
import { changesUserAccess } from "../infrastructure/foundry/user-access-change.js?v=1.6.25";

const HOOKS_REGISTERED_KEY = `${MODULE_ID}.combatHooksRegistered`;
const TOKEN_MOVEMENT_UPDATE_FIELDS = new Set(["_id", "_stats", "_movementHistory", "x", "y", "elevation", "rotation"]);
const CHARACTER_SHEET_RENDER_HOOKS = Object.freeze([
  "renderActorSheet",
  "renderActorSheet5eCharacter2",
  "renderActorSheet5eCharacter",
  "renderCharacterActorSheet"
]);

function completeSorcererReactionCheckWhenNoSpellService(usageConfig = {}) {
  if (!usageConfig?.[MODULE_ID]?.sorcererAutomationPreflight) {
    return;
  }
  usageConfig.flags ??= {};
  usageConfig.flags[MODULE_ID] ??= {};
  usageConfig.flags[MODULE_ID].reactionCheckComplete = true;
}

function canUseActivityFromLiveToken(activity) {
  const actor = activity?.actor ?? activity?.item?.actor;
  if (actor?.isToken !== true) return true;
  const token = actor.token, scene = token?.parent;
  if (!token?.id || scene?.documentName !== "Scene" || typeof scene.tokens?.get !== "function") return true;
  let current;
  try { current = scene.tokens.get(token.id); } catch { return true; }
  if (current === token) return true;
  globalThis.ui?.notifications?.warn?.("Исходный токен больше не находится на этой сцене. Откройте лист заново с актуального токена.");
  return false;
}

function combatTurnChangeDirection(previous = {}, current = {}) {
  const previousRound = Number(previous?.round);
  const currentRound = Number(current?.round);
  if (!Number.isInteger(previousRound) || !Number.isInteger(currentRound)) {
    return 0;
  }
  if (currentRound !== previousRound) {
    return Math.sign(currentRound - previousRound);
  }

  const previousTurn = Number(previous?.turn);
  const currentTurn = Number(current?.turn);
  if (!Number.isInteger(previousTurn) || !Number.isInteger(currentTurn)) {
    return 0;
  }
  return Math.sign(currentTurn - previousTurn);
}

export function registerCombatHooks(moduleApi) {
  Hooks.on("midi-qol.preTargetingV2", context => startSteelWind(context));
  const sandChild = moduleApi?.sandChildService;
  if (sandChild && globalThis.game?.system?.id === "dnd5e") {
    const runSand = task => Promise.resolve(task).catch(error => console.error(`${MODULE_ID} | Sand Child automation failed.`, error));
    Hooks.on("dnd5e.preUseActivity", (activity, usage, _dialog, message) => sandChild.prepareManifestation(activity, usage, message));
    Hooks.on("dnd5e.postUseActivity", (activity, _usage, results) => { void runSand(sandChild.requestManifestation(activity, results)); });
    Hooks.on("dnd5e.rollAttack", (rolls, { subject } = {}) => {
      if (!rolls?.length || subject?.item?.type !== "weapon") return;
      void runSand(sandChild.attackCompleted({ token: sandChild.tokenForActor(subject.actor), item: subject.item,
        attackId: rolls[0], attackMode: rolls[0].options?.attackMode }));
    });
    Hooks.on("midi-qol.AttackRollComplete", workflow => {
      if (!workflow?.attackRoll || workflow.item?.type !== "weapon") return;
      void runSand(sandChild.attackCompleted({ token: workflow.token?.document ?? workflow.token ?? sandChild.tokenForActor(workflow.actor),
        item: workflow.item, attackId: workflow.attackRoll, attackMode: workflow.attackRoll.options?.attackMode }));
    });
    Hooks.on("createItem", item => {
      void runSand(sandChild.repairItem(item));
      if (item.type === "equipment" && item.system?.equipped) void runSand(sandChild.reconcileActor(item.actor));
    });
    Hooks.on("updateItem", (item, changed) => {
      if (item.type === "equipment" && (Object.hasOwn(changed.system ?? {}, "equipped") || Object.hasOwn(changed.system ?? {}, "type")
        || Object.hasOwn(changed, "system.equipped") || Object.hasOwn(changed, "system.type.value"))) void runSand(sandChild.reconcileActor(item.actor));
    });
    for (const hook of ["createActiveEffect", "updateActiveEffect"]) Hooks.on(hook, (effect, changed) => {
      if (effect.statuses?.size || changed?.statuses) void runSand(sandChild.reconcileActor(effect.actor ?? effect.parent));
      void runSand(sandChild.observeManifestationEffect(effect));
      if (effect.flags?.[MODULE_ID]?.sandChildManifestation) moduleApi.sandChildPlacement?.refreshTokenHud(effect.parent);
    });
    Hooks.on("deleteActiveEffect", effect => {
      const state = effect.flags?.[MODULE_ID]?.sandChildManifestation;
      if (!state) return;
      moduleApi.sandChildPlacement?.close(state.tokenUuid);
      moduleApi.sandChildPlacement?.refreshTokenHud(effect.parent);
      void runSand(sandChild.observeManifestationEffect(effect));
    });
    const presentSandMovement = (token, user, observe) => {
      const currentUser = globalThis.game?.user;
      const localUser = user?.id === currentUser?.id;
      if (!localUser && !sandChild.isActiveGM() && !token.actor?.testUserPermission?.(currentUser, "OWNER")) return;
      const observation = observe();
      moduleApi.sandChildPlacement?.closeStale();
      void runSand(observation.then(opportunity => {
        if (opportunity && localUser) return moduleApi.sandChildPlacement?.open(token, opportunity);
      }));
    };
    const observeSandMovement = (token, movement, operation, user) => presentSandMovement(token, user,
      () => sandChild.observeMovement(token, movement, user, operation));
    Hooks.on("moveToken", observeSandMovement);
    Hooks.on("updateToken", (token, changed, operation, userId) => {
      if (Object.hasOwn(changed.flags?.[MODULE_ID] ?? {}, "sandChildCover")
        || Object.hasOwn(changed, `flags.${MODULE_ID}.sandChildCover`)) moduleApi.sandChildPlacement?.refreshTokenHud(token.actor);
      const recorded = Object.hasOwn(changed, "_movementHistory");
      if (!recorded && !["x", "y", "width", "height", "elevation"].some(key => Object.hasOwn(changed, key))) return;
      const native = token.movement;
      const route = operation?._movement?.[token.id];
      if (route && native?.id === route.id) {
        if (native.state === "completed") observeSandMovement(token, native, operation, native.user);
        return;
      }
      if (route?.pending?.waypoints?.length) return;
      const game = globalThis.game;
      const user = game?.users?.get?.(userId) ?? (game?.user?.id === userId ? game.user : null);
      if (recorded && user && !operation?.isUndo && !operation?.isPaste) {
        presentSandMovement(token, user, () => sandChild.observeRecordedMovement(token, user, operation ?? {}));
        return;
      }
      void runSand(sandChild.forgetToken(token, { blockRecorded: true }));
      moduleApi.sandChildPlacement?.closeStale();
      void runSand(sandChild.reconcileCover(token));
    });
    Hooks.on("createToken", token => {
      if (token.actorLink) void runSand(sandChild.reconcileActor(token.actor));
    });
    for (const event of ["createTile", "updateTile", "deleteTile"]) Hooks.on(event, tile => {
      void runSand(sandChild.observeTile(tile, event === "deleteTile"));
    });
    Hooks.on("updateWorldTime", worldTime => {
      moduleApi.sandChildPlacement?.closeStale();
      void runSand(sandChild.expireSand(worldTime));
    });
    Hooks.on("combatTurnChange", () => moduleApi.sandChildPlacement?.closeStale());
    Hooks.on("canvasReady", canvas => { void runSand(sandChild.initializeScene(canvas?.scene ?? globalThis.canvas?.scene)); });
    Hooks.on("deleteToken", token => {
      moduleApi.sandChildPlacement?.close(token.uuid);
      void runSand(sandChild.forgetToken(token, { removed: true }));
    });
  }
  const hasStatusService = Boolean(moduleApi?.combatStatusService);
  const hasAttackService = Boolean(moduleApi?.combatAttackService);
  const hasRaceService = Boolean(moduleApi?.raceAutomationService);
  const hasFighterService = Boolean(moduleApi?.fighterAutomationService);
  const hasSorcererService = Boolean(moduleApi?.sorcererAutomationService);
  const hasElementalAdeptService = Boolean(moduleApi?.elementalAdeptAutomationService);
  const hasPaladinService = Boolean(moduleApi?.paladinAutomationService);
  const hasPaladinDogmaService = Boolean(moduleApi?.paladinDogmaAutomationService);
  const hasRogueService = Boolean(moduleApi?.rogueAutomationService);
  const hasAttackRollBoostService = Boolean(moduleApi?.attackRollBoostService);
  const hasPerformerService = Boolean(moduleApi?.performerAutomationService);
  const hasBardicInspirationCompatService = Boolean(moduleApi?.bardicInspirationCompatService);
  const hasEnvironmentService = Boolean(moduleApi?.environmentAutomationService);
  const hasSpellService = Boolean(moduleApi?.spellAutomationService);
  const hasReactionCapabilityIndex = Boolean(moduleApi?.reactionCapabilityIndex);
  const hasRuneKnightService = Boolean(moduleApi?.runeKnightAutomationService);
  const hasSizeService = Boolean(moduleApi?.sizeAutomationService);
  const hasCurseEaterService = Boolean(moduleApi?.curseEaterAutomationService);
  const curseUpgrades = moduleApi?.curseUpgradeAutomationService;
  const simpleUpgrades = moduleApi?.itemUpgradeAutomationService;
  const hasGrappleService = Boolean(moduleApi?.grappleAutomationService);
  const hasMagicItemsCompendium = Boolean(moduleApi?.magicItemsCompendium);
  const hasAlchemyBombService = Boolean(moduleApi?.alchemyBombRuntimeService);
  const hasAlchemyReagentService = Boolean(moduleApi?.alchemyReagentService);
  if (!moduleApi?.reactionQueueService && !moduleApi?.midiReactionAdapter && !hasStatusService && !hasAttackService && !hasRaceService && !hasFighterService && !hasSorcererService && !hasElementalAdeptService && !hasPaladinService && !hasPaladinDogmaService && !hasRogueService && !hasAttackRollBoostService && !hasPerformerService && !hasBardicInspirationCompatService && !hasEnvironmentService && !hasSpellService && !hasReactionCapabilityIndex && !hasRuneKnightService && !hasSizeService && !hasCurseEaterService && !hasGrappleService && !hasMagicItemsCompendium && !hasAlchemyBombService && !hasAlchemyReagentService && !curseUpgrades && !simpleUpgrades) {
    return;
  }

  if (game[HOOKS_REGISTERED_KEY]) {
    return;
  }
  game[HOOKS_REGISTERED_KEY] = true;
  if (game.system?.id === "dnd5e") {
    Hooks.on("dnd5e.preUseActivity", prepareHardySpiritUse);
    Hooks.on("dnd5e.postUseActivity", (activity, _usage, results) => {
      void applyHardySpiritHealing(activity, results).catch(error => console.error(`${MODULE_ID} | Hardy Spirit healing failed.`, error));
    });
  }

  if (hasPaladinService) moduleApi.paladinAutomationService.registerMagistrateEffectIndex?.(Hooks);

  Hooks.on("dnd5e.preUseActivity", canUseActivityFromLiveToken);

  if (hasAttackService) {
    Hooks.on("midi-qol.DamageRollComplete", workflow => moduleApi.combatAttackService.applyMidiMountedChargeDamage?.(workflow).catch(error => {
      console.error(`${MODULE_ID} | Mounted weapon damage failed.`, error);
      globalThis.ui?.notifications?.warn?.(error.message);
      return true;
    }));
    Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => moduleApi.combatAttackService.applyMountedChargePreCalculateDamage?.(actor, damages, options) ?? true);
    Hooks.on("midi-qol.preCheckHits", workflow=>moduleApi.combatAttackService.applyMidiFirearmMisfire?.(workflow));
    Hooks.on("midi-qol.hitsChecked", workflow=>moduleApi.combatAttackService.applyMidiFirearmMisfire?.(workflow,{afterHits:true}));
    Hooks.on("midi-qol.preDamageRoll", workflow=>moduleApi.combatAttackService.canRollFirearmDamage?.(workflow));
    Hooks.on("renderChatLog", (_app,html)=>moduleApi.combatAttackService.refreshFirearmChatActions?.(html?.[0]??html));
    Hooks.on("dnd5e.postAttackRollConfiguration", (rolls,config)=>moduleApi.combatAttackService.validateAmmunitionRollConfiguration?.(rolls,config));
    Hooks.on("midi-qol.preAttackRoll", workflow=>moduleApi.combatAttackService.prepareAmmunitionWorkflow?.(workflow));
    Hooks.on("midi-qol.preDamageRoll", (workflow,activity,config)=>{if(config && workflow?.rebreyaAmmunitionShot){config.rebreyaAmmunitionShot=workflow.rebreyaAmmunitionShot;const data=workflow.rebreyaAmmunitionShot.data;if(data)config.ammunition=new Item.implementation({...structuredClone(data),system:{...structuredClone(data.system),quantity:1}},{parent:activity?.actor??workflow.actor});}return true;});
    Hooks.on("renderChatMessageHTML", (message,html)=>moduleApi.combatAttackService.renderAmmunitionNotice?.(message,html));
    Hooks.on("midi-qol.preAttackRollConfig", workflow => ignoreProneFireDisadvantage(workflow));
    Hooks.on("dnd5e.preApplyEnchantment", (item, data, {activity}={}) => canApplyFirearmTuning(item,activity,data));
    Hooks.on("dnd5e.canEnchant", (activity,item,errors) => allowMagicalFirearmTuning(activity,item,errors));
    Hooks.on("dnd5e.postUseActivity", activity => { startTuningForAreaFire(activity,Number(game.time?.worldTime)).catch(error=>console.error(`${MODULE_ID} | Failed to start firearm tuning.`,error)); });
  }

  if (moduleApi?.alchemyCraftingService) {
    const preventExpiredPotion = (activity) => {
      if (canUseCraftedPotion(activity?.item, globalThis.game?.time?.worldTime ?? 0)) return true;
      const pending = activity?.item?.flags?.[MODULE_ID]?.alchemyCraft?.pending;
      globalThis.ui?.notifications?.warn?.(pending ? "Выдача зелья ещё подтверждается." : "Срок хранения полевого зелья истёк.");
      return false;
    };
    Hooks.on("dnd5e.preUseActivity", preventExpiredPotion);
    Hooks.on("dnd5e.preActivityConsumption", preventExpiredPotion);
    Hooks.on("preDeleteItem", (item, options) => {
      const flags = item?.flags?.[MODULE_ID];
      if (!flags?.alchemyCraft?.pending && !flags?.alchemyAspectCredit
        && (!flags?.alchemyPlantDebit || options?.rebreyaAlchemyExtraction)) return true;
      globalThis.ui?.notifications?.warn?.("Выдача алхимии ещё подтверждается.");
      return false;
    });
  }

  if (hasAlchemyReagentService) {
    const service = moduleApi.alchemyReagentService;
    const report = (error) => {
      console.error(`${MODULE_ID} | Failed to track potion reagents.`, error);
      globalThis.ui?.notifications?.error?.(error?.message ?? "Не удалось учесть реагенты зелья.");
    };
    Hooks.on("dnd5e.preUseActivity", (activity, usage, dialog, message) => {
      try { return service.handlePreUse(activity, usage, dialog, message); }
      catch (error) { report(error); return false; }
    });
    Hooks.on("dnd5e.preActivityConsumption", (activity) => {
      try { return service.handlePreConsumption(activity); }
      catch (error) { report(error); return false; }
    });
    Hooks.on("dnd5e.postUseActivity", (activity, usage, results) => {
      service.handleUse(activity, usage, results).catch(report);
      return true;
    });
    Hooks.on("updateItem", (item, changed, _options, userId) => {
      Promise.resolve(service.observeItemConsumption(item, changed, userId)).catch(report);
    });
    Hooks.on("deleteItem", (item, _options, userId) => {
      Promise.resolve(service.observeItemConsumption(item, {}, userId, { deleted: true })).catch(report);
    });
    Hooks.on("midi-qol.RollComplete", (workflow) => {
      service.handleMidiComplete(workflow).catch(report);
      return true;
    });
    Hooks.on("midi-qol.preAbort", (workflow) => {
      service.handleMidiAbort(workflow).catch(report);
      return true;
    });
    Hooks.on("updateWorldTime", (worldTime, deltaSeconds) => service.refreshOpenSheets(worldTime, deltaSeconds));
  }

  if (hasAttackService) {
    Hooks.on("midi-qol.hitsChecked", async workflow => {
      await moduleApi.combatAttackService.resolveWhirlwindHits(workflow);
      return moduleApi.combatAttackService.chooseWhirlwindEffectTarget(workflow);
    });
    Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => moduleApi.combatAttackService.applyWhirlwindDamage(actor, damages, options));
    Hooks.on("dnd5e.activityConsumption", (activity, _usage, _message, updates) => moduleApi.combatAttackService.routeWhirlwindConsumption(activity, updates));
    Hooks.on("midi-qol.preDamageRoll", async workflow => {
      await moduleApi.combatAttackService.resolveWhirlwindHits(workflow);
      return moduleApi.combatAttackService.chooseWhirlwindEffectTarget(workflow);
    });
    Hooks.on("midi-qol.preApplyDynamicEffects", workflow => moduleApi.combatAttackService.scopeWhirlwindEffects(workflow));
    for (const hook of ["midi-qol.postApplyDynamicEffects", "midi-qol.preAbort"]) {
      Hooks.on(hook, workflow => moduleApi.combatAttackService.scopeWhirlwindEffects(workflow, true));
    }
  }

  if (moduleApi.midiReactionAdapter) {
    Hooks.on("midi-qol.midiReady", () => moduleApi.midiReactionAdapter.initialize());
    if (globalThis.game?.release?.generation >= 14) Hooks.on("preCreateActiveEffect", normalizeAppliedShield);
    Hooks.on("midi-qol.preDamageRollComplete", workflow => moduleApi.midiReactionAdapter.prepareMagicMissileReactions(workflow));
    Hooks.on("dnd5e.calculateDamage", (actor, damages, options) => moduleApi.midiReactionAdapter.applyMagicMissileShield(actor, damages, options));
    if (globalThis.game?.release?.generation === 13) {
      Hooks.on("combatTurnChange", (combat, previous, current) => {
        if (isActiveGmClient(globalThis.game) && combatTurnChangeDirection(previous, current) > 0) {
          return expireV13ShieldAtTurnStart(combat.combatant?.actor);
        }
      });
    }
  }
  if (moduleApi.reactionQueueService) {
    Hooks.on("userConnected", (user, connected) => moduleApi.reactionQueueService.recoverExpiredReactionMessages(connected === false ? user.id : undefined));
    Hooks.on("renderChatMessageHTML", (message, html) => moduleApi.reactionQueueService.renderChatDecision?.(message, html));
  }

  if (hasAlchemyBombService) {
    Hooks.on("midi-qol.preItemRollV2", async ({ workflow } = {}) => {
      try {
        return await moduleApi.alchemyBombRuntimeService.prepareWorkflow(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to prepare alchemy bomb workflow.`, error);
        globalThis.ui?.notifications?.error?.(error?.message ?? "Не удалось подготовить бросок бомбы.");
        return false;
      }
    });
    for (const event of ["preWaitForSaves", "preCheckSaves", "preAllRollsComplete", "preApplyDynamicEffects"]) {
      Hooks.on(`midi-qol.${event}`, async (workflow) => {
        await moduleApi.alchemyBombRuntimeService.excludeBombTarget(workflow);
        return true;
      });
    }
    Hooks.on("midi-qol.RollComplete", async (workflow) => {
      try {
        await moduleApi.alchemyBombRuntimeService.completeWorkflow(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to complete alchemy bomb workflow.`, error);
        globalThis.ui?.notifications?.error?.(error?.message ?? "Не удалось применить эффект бомбы.");
      }
      return true;
    });
    Hooks.on("midi-qol.preAbort", async (workflow) => {
      await moduleApi.alchemyBombRuntimeService.abortWorkflow(workflow).catch((error) => {
        console.error(`${MODULE_ID} | Failed to abort alchemy bomb workflow.`, error);
      });
      return true;
    });
    Hooks.on("updateWorldTime", (worldTime) => moduleApi.alchemyBombRuntimeService
      .cleanupExpiredStickyZones(worldTime)
      .catch((error) => console.error(`${MODULE_ID} | Failed to clean expired sticky bomb zones.`, error)));
  }

  if (simpleUpgrades) {
    const run = promise => Promise.resolve(promise).catch(error => console.error(`${MODULE_ID} | Simple item upgrade sync failed.`, error));
    for (const event of ["createItem", "deleteItem", "createActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(event, (document, options) => run(simpleUpgrades.handleChanged(document, options)));
    }
    for (const event of ["updateActor", "updateItem", "updateActiveEffect"]) {
      Hooks.on(event, (document, changed, options) => run(simpleUpgrades.handleChanged(document, options, changed)));
    }
    Hooks.on("createToken", token => run(simpleUpgrades.handleWeaponModLightTokenChange?.(token)));
    Hooks.on("updateToken", (token, changed = {}) => {
      const ownerChanged = Object.hasOwn(changed, "actorId") || Object.hasOwn(changed, "actorLink");
      if (ownerChanged) return run(simpleUpgrades.handleWeaponModLightTokenChange?.(token, { ownerChanged }));
      if (["x", "y", "rotation", "elevation", "width", "height", "shape"].some(key => Object.hasOwn(changed, key))) {
        return run(simpleUpgrades.moveWeaponModLights?.(token));
      }
    });
    Hooks.on("deleteToken", token => run(simpleUpgrades.handleWeaponModLightTokenChange?.(token, { deleted: true })));
    for (const event of ["userConnected", "updateUser"]) {
      Hooks.on(event, () => simpleUpgrades.invalidateWeaponModLightsOnAuthorityLoss?.());
    }
  }

  if (curseUpgrades) {
    curseUpgrades.registerWorldExpiryIndex?.(Hooks);
    const report = error => console.error(`${MODULE_ID} | Curse upgrade automation failed.`, error);
    const run = promise => Promise.resolve(promise).catch(report);
    Hooks.on("preUpdateActor", (actor, changed, options) => curseUpgrades.preUpdateActor(actor, changed, options));
    Hooks.on("updateActor", (actor, changed, options) => run(curseUpgrades.actorUpdated(actor, changed, options)));
    for (const event of ["createItem", "deleteItem", "createActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(event, (document, options) => run(curseUpgrades.handleChanged(document, options)));
    }
    for (const event of ["updateItem", "updateActiveEffect"]) Hooks.on(event, (document, _changed, options) => run(curseUpgrades.handleChanged(document, options)));
    Hooks.on("dnd5e.preUseActivity", activity => curseUpgrades.preUse(activity));
    Hooks.on("dnd5e.preRollDeathSave", config => curseUpgrades.preDeathSave(config));
    Hooks.on("dnd5e.rollInitiative", (actor, combatants) => run(curseUpgrades.initiative(actor, combatants)));
    Hooks.on("updateCombatant", (combatant, changed) => { if (Object.hasOwn(changed, "initiative")) return run(curseUpgrades.initiative(combatant.actor, [combatant])); });
    Hooks.on("combatTurnChange", (combat, previous, current) => hasGroupedCombatPhases(combat) ? undefined : run(curseUpgrades.combatChanged(combat, previous, current)));
    Hooks.on("updateWorldTime", () => run(curseUpgrades.expireOutsideCombat()));
    Hooks.on("dnd5e.preRollDamage", config => curseUpgrades.damage.preRollDamage(config));
    Hooks.on("dnd5e.preApplyDamage", (actor, amount, updates, options) => curseUpgrades.preApplyDamage(actor, amount, updates, options));
    Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => curseUpgrades.damage.preCalculateDamage(actor, damages, options));
    Hooks.on("midi-qol.dnd5ePreCalculateDamage", (actor, damages, options) => curseUpgrades.damage.midiPreCalculateDamage(actor, damages, options));
    Hooks.on("dnd5e.calculateDamage", (actor, damages, options) => curseUpgrades.damage.calculateDamage(actor, damages, options));
    Hooks.on("midi-qol.dnd5eCalculateDamage", (actor, damages, options) => curseUpgrades.damage.midiCalculateDamage(actor, damages, options));
    Hooks.on("midi-qol.postCheckSaves", workflow => curseUpgrades.saves.applyMidiPostCheckSaves(workflow));
    Hooks.on("dnd5e.preRollAttack", config => curseUpgrades.attacks.preRollAttack(config));
    Hooks.on("midi-qol.preAttackRoll", workflow => curseUpgrades.attacks.midiPreAttackRoll(workflow));
    Hooks.on("midi-qol.preTargetDamageApplication", (token, context) => curseUpgrades.damage.preTargetDamageApplication(token, context));
    Hooks.on("midi-qol.RollComplete", async workflow => {
      try { await curseUpgrades.bloodHit(workflow); }
      finally { curseUpgrades.attacks.releaseWorkflow(workflow); }
    });
    Hooks.on("midi-qol.preAbort", workflow => curseUpgrades.attacks.releaseWorkflow(workflow));
    Hooks.on("dnd5e.rollAttack", (rolls, data) => {
      const activity = data?.subject; const actor = activity?.actor ?? activity?.item?.actor;
      if (actor && activity.item?.type === "weapon" && rolls?.length) return run(curseUpgrades.attackOccurred(actor, activity.item, globalThis.crypto.randomUUID()));
    });
  }

  if (hasMagicItemsCompendium) {
    Hooks.on("dnd5e.preUseActivity", (activity, usage) => {
      if (activity?.flags?.[MODULE_ID]?.magicItemRuntime?.action === "store-spell" && isSpellRing(activity.item)) {
        void moduleApi.openSpellStoringRing(activity.item);
        return false;
      }
      return prepareRingUse(activity, usage);
    });
    Hooks.on("dnd5e.preActivityConsumption", prepareRingUse);
    Hooks.on("dnd5e.preApplyDamage", (actor, amount, updates, options) => {
      return moduleApi.magicItemsCompendium.captureDnd5ePreApplyDamage?.(actor, amount, updates, options) ?? true;
    });
    Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
      moduleApi.magicItemsCompendium.applyDnd5eApplyDamage?.(actor, amount, options)?.catch((error) => {
        console.error(`${MODULE_ID} | Failed to roll Sword of Vengeance save.`, error);
      });
      return true;
    });
    Hooks.on("dnd5e.rollHitDie", (rolls, context) => {
      try {
        return moduleApi.magicItemsCompendium.applyDnd5eRollHitDie(rolls, context);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply magic-item Hit Die healing.`, error);
        return true;
      }
    });
    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.magicItemsCompendium.applyDnd5ePostUseActivity(activity, usageConfig, results).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply magic-item activity automation.`, error);
      });
      return true;
    });
  }

  if (hasGrappleService) registerGrappleHooks(moduleApi.grappleAutomationService);

  if (hasCurseEaterService) {
    const service = moduleApi.curseEaterAutomationService;
    const handleError = (error) => {
      console.error(`${MODULE_ID} | Failed to synchronize Curse Eater automation.`, error);
    };
    Hooks.on("updateActor", (actor, changed, options) => {
      service.handleActorChanged(actor, changed, options).catch(handleError);
    });
    Hooks.on("createItem", (item, options) => {
      service.handleItemChanged(item, options).catch(handleError);
    });
    Hooks.on("updateItem", (item, _changed, options) => {
      service.handleItemChanged(item, options).catch(handleError);
    });
    Hooks.on("deleteItem", (item, options) => {
      service.handleItemChanged(item, options).catch(handleError);
    });
    Hooks.on("createActiveEffect", (effect, options) => {
      service.handleActiveEffectChanged(effect, null, options).catch(handleError);
    });
    Hooks.on("updateActiveEffect", (effect, changed, options) => {
      service.handleActiveEffectChanged(effect, changed, options).catch(handleError);
    });
    Hooks.on("deleteActiveEffect", (effect, options) => {
      service.handleActiveEffectChanged(effect, null, options).catch(handleError);
    });
    Hooks.on("dnd5e.preUseActivity", (activity, usageConfig) => {
      try {
        return service.applyDnd5ePreUseActivity(activity, usageConfig);
      }
      catch (error) {
        handleError(error);
        return true;
      }
    });
  }

  if (hasSizeService) {
    const handleSizeError = (error) => {
      console.error(`${MODULE_ID} | Failed to synchronize character size modifiers.`, error);
    };
    Hooks.on("updateActor", (actor, changed, options) => {
      moduleApi.sizeAutomationService.handleActorUpdated(actor, changed, options).catch(handleSizeError);
    });
    Hooks.on("createActiveEffect", (effect, options) => {
      moduleApi.sizeAutomationService.handleActiveEffectChanged(effect, options).catch(handleSizeError);
    });
    Hooks.on("updateActiveEffect", (effect, _changed, options) => {
      moduleApi.sizeAutomationService.handleActiveEffectChanged(effect, options).catch(handleSizeError);
    });
    Hooks.on("deleteActiveEffect", (effect, options) => {
      moduleApi.sizeAutomationService.handleActiveEffectChanged(effect, options).catch(handleSizeError);
    });
    for (const hookName of CHARACTER_SHEET_RENDER_HOOKS) {
      Hooks.on(hookName, (app) => {
        moduleApi.sizeAutomationService.syncActor(app?.actor ?? app?.document).catch(handleSizeError);
      });
    }
  }

  if (hasReactionCapabilityIndex) {
    const index = moduleApi.reactionCapabilityIndex;
    const parentActor = (document) => document?.actor ?? document?.parent ?? null;
    const refreshParentActor = (document) => {
      const actor = parentActor(document);
      if (actor) {
        index.refreshActor(actor);
      }
    };

    Hooks.on("canvasReady", (scene) => index.rebuildScene(scene ?? globalThis.canvas?.scene));
    Hooks.on("createActor", (actor) => index.refreshActor(actor));
    Hooks.on("updateActor", (actor) => index.refreshActor(actor));
    Hooks.on("deleteActor", (actor) => index.removeActor(actor));
    for (const hookName of ["createItem", "updateItem", "deleteItem"]) {
      Hooks.on(hookName, refreshParentActor);
    }
    for (const hookName of ["createActiveEffect", "deleteActiveEffect"]) {
      Hooks.on(hookName, refreshParentActor);
    }
    Hooks.on("updateActiveEffect", (effect, changed) => {
      const actor = parentActor(effect);
      if (actor) index.refreshActor(actor, { effect, changed });
    });
    Hooks.on("createToken", (tokenDocument) => {
      index.refreshToken(tokenDocument);
    });
    Hooks.on("updateToken", (tokenDocument,changed = {},options) => {
      if (Object.keys(changed).some(key => !TOKEN_MOVEMENT_UPDATE_FIELDS.has(key))) index.refreshToken(tokenDocument);
      moduleApi.combatAttackService?.noteChargeMovement?.(tokenDocument, changed);
      moduleApi.combatAttackService?.handleWeaponModTokenMove?.(tokenDocument,changed,options)?.catch(error=>console.error(`${MODULE_ID} | Weapon mod movement failed.`,error));
    });
    Hooks.on("deleteToken", (tokenDocument) => {
      index.removeToken(tokenDocument?.uuid ?? tokenDocument?.document?.uuid ?? tokenDocument?.id);
    });
    Hooks.on("updateUser", (_user, changes) => {
      if (changesUserAccess(changes)) index.rebuildScene(globalThis.canvas?.scene);
    });
  }

  const clearCombatReaction = (combat, combatant) => moduleApi.combatAttackService?.handleReactionCombatEnd?.(combat, combatant);
  if (hasAttackService || hasReactionCapabilityIndex) {
    Hooks.on("deleteCombat", combat => {
      moduleApi.reactionCapabilityIndex?.invalidateScene(combat?.scene?.id ?? combat?.scene?._id ?? combat?.scene ?? globalThis.canvas?.scene?.id);
      moduleApi.combatAttackService?.handleWeaponModTurnChange?.(combat, { ended: true })?.catch(error => console.error(`${MODULE_ID} | Weapon mod combat cleanup failed.`, error));
      return clearCombatReaction(combat);
    });
  }
  if (hasAttackService) {
    Hooks.on("deleteCombatant", combatant => clearCombatReaction(combatant.parent, combatant));
    if (moduleApi.midiReactionAdapter) {
      Hooks.on("midi-qol.preSetReactionUsed", actor => moduleApi.combatAttackService.isReactionTracked(actor));
    }
  }

  if (hasRuneKnightService) {
    const handleRuneKnightItem = (item, ...args) => {
      const userId = args.at(-1);
      if (typeof userId === "string" && game.user?.id !== userId) return;
      moduleApi.runeKnightAutomationService.handleEmbeddedItemChange(item).catch((error) => {
        console.error(`${MODULE_ID} | Failed to synchronize Rune Knight item resources.`, error);
      });
    };
    const handleRuneKnightEffect = (effect, ...args) => {
      const userId = args.at(-1);
      if (typeof userId === "string" && game.user?.id !== userId) return;
      moduleApi.runeKnightAutomationService.handleEmbeddedEffectChange(effect).catch((error) => {
        console.error(`${MODULE_ID} | Failed to synchronize Rune Knight source effects.`, error);
      });
    };
    for (const hookName of ["createItem", "updateItem"]) {
      Hooks.on(hookName, handleRuneKnightItem);
    }
    Hooks.on("deleteItem", (item, options, userId) => {
      const activeGm = getActiveGm(game);
      if (!activeGm) return handleRuneKnightItem(item, options, userId);
      if (activeGm.id === game.user?.id) return handleRuneKnightItem(item);
    });
    for (const hookName of ["createActiveEffect", "updateActiveEffect"]) {
      Hooks.on(hookName, handleRuneKnightEffect);
    }
    Hooks.on("deleteActiveEffect", (effect, _options, userId) => {
      if (userId && game.user?.id !== userId) return;
      moduleApi.runeKnightAutomationService.handleEmbeddedEffectDeletion(effect).catch((error) => {
        console.error(`${MODULE_ID} | Failed to restore Rune Knight form state.`, error);
      });
    });
    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.runeKnightAutomationService.applyDnd5ePostUseActivity(activity, usageConfig, results).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply Rune Knight activity automation.`, error);
      });
      return true;
    });
    Hooks.on("dnd5e.preRollTool", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.runeKnightAutomationService.applyDnd5ePreRollToolCheck(rollConfig, dialogConfig, messageConfig);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Fire Rune tool expertise.`, error);
        return true;
      }
    });
    Hooks.on("dnd5e.preRollAttack", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.runeKnightAutomationService.applyDnd5eStormRollMode(
          rollConfig,
          dialogConfig,
          messageConfig,
          "attack"
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply the resolved Storm Rune attack mode.`, error);
        return true;
      }
    });
    Hooks.on("dnd5e.preRollD20Test", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.runeKnightAutomationService.applyDnd5eStormRollMode(
          rollConfig,
          dialogConfig,
          messageConfig,
          "check"
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply the resolved Storm Rune check mode.`, error);
        return true;
      }
    });
    Hooks.on("dnd5e.preRollDamage", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.runeKnightAutomationService.applyDnd5eGiantMightDamage(
          rollConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Giant's Might native damage.`, error);
        return true;
      }
    });
    Hooks.on("dnd5e.preRollSavingThrow", (rollConfig, dialogConfig, messageConfig) => {
      try {
        moduleApi.runeKnightAutomationService.applyDnd5ePreRollSavingThrow(rollConfig, dialogConfig, messageConfig);
        return moduleApi.runeKnightAutomationService.applyDnd5eStormRollMode(
          rollConfig,
          dialogConfig,
          messageConfig,
          "save"
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Rune Knight saving-throw modifiers.`, error);
        return true;
      }
    });
    Hooks.on("dnd5e.rollDamage", (rolls) => moduleApi.runeKnightAutomationService.commitDnd5eGiantMightDamage(rolls));
    Hooks.on("preCreateActiveEffect", (effect, data, options) => {
      try {
        return moduleApi.runeKnightAutomationService.prepareActiveEffectCreate(effect, data, options);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Storm Rune surprise immunity.`, error);
        return true;
      }
    });
    Hooks.on("midi-qol.preAttackRoll", async (workflow) => {
      try {
        await moduleApi.runeKnightAutomationService.applyMidiStormPreRoll(workflow, "attack");
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to resolve Storm Rune before an attack roll.`, error);
      }
      return true;
    });
    Hooks.on("midi-qol.preTargetSave", async (target, workflow, saveDetails) => {
      try {
        await moduleApi.runeKnightAutomationService.applyMidiTargetSave(target, workflow, saveDetails);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to resolve Storm Rune before a saving throw.`, error);
      }
      return true;
    });
    Hooks.on("midi-qol.hitsChecked", async (workflow) => {
      try {
        return await moduleApi.runeKnightAutomationService.applyMidiHitsChecked(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to prepare Rune Knight hit automation.`, error);
        return true;
      }
    });
    Hooks.on("midi-qol.preDamageRollComplete", async (workflow) => {
      try {
        return await moduleApi.runeKnightAutomationService.applyMidiPreDamageRollComplete(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Rune Knight bonus damage.`, error);
        return true;
      }
    });
    Hooks.on("midi-qol.RollComplete", async (workflow) => {
      try {
        return await moduleApi.runeKnightAutomationService.applyMidiRollComplete(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to clear Rune Knight workflow state.`, error);
        return true;
      }
    });
  }

  if (hasStatusService) {
    Hooks.on("midi-qol.RollComplete", (workflow) => {
      return moduleApi.combatStatusService.handleMidiRollComplete(workflow).then(async changed => {
        if (changed) await moduleApi.publishDecayingRecoveryForWorkflow?.(workflow);
        return changed;
      }).catch((error) => {
        console.error(`${MODULE_ID} | Failed to advance decaying damage after Midi-QOL workflow.`, error);
        return false;
      });
    });

    Hooks.on("updateActor", (actor, changed) => {
      if (changed && Object.keys(changed).some(key =>
        key === "ownership" || key === "==ownership" || key === "-=ownership" || key.startsWith("ownership.")
      )) {
        moduleApi.combatStatusService.handleActorOwnershipUpdate?.(actor).catch((error) => {
          console.error(`${MODULE_ID} | Failed to reconcile frightened effects after ownership change.`, error);
        });
      }
      moduleApi.combatStatusService.handleActorHpUpdate(actor, changed).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle actor HP update for status sync.`, error);
      });
    });

    Hooks.on("renderTokenHUD", (app, html) => {
      moduleApi.sandChildPlacement?.bindTokenHud(app, html);
      moduleApi.combatStatusService.bindTokenHud(app, html).catch((error) => {
        console.error(`${MODULE_ID} | Failed to bind token HUD status interactions.`, error);
      });
    });

    Hooks.on("preCreateActiveEffect", (effect, _data, options) => {
      try {
        moduleApi.combatStatusService.prepareActiveEffectCreate(effect, options);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to prepare active effect creation for status sync.`, error);
      }
    });

    Hooks.on("preDeleteActiveEffect", (effect, options) => {
      try {
        moduleApi.combatStatusService.prepareActiveEffectDelete(effect, options);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to prepare active effect deletion for status sync.`, error);
      }
    });

    Hooks.on("createActiveEffect", (effect) => {
      moduleApi.combatStatusService.handleActiveEffectCreated(effect).catch((error) => {
        console.error(`${MODULE_ID} | Failed to sync discreet status after effect creation.`, error);
      });
    });

    Hooks.on("updateActiveEffect", (effect, changed) => {
      moduleApi.combatStatusService.handleActiveEffectUpdate(effect, changed).catch((error) => {
        console.error(`${MODULE_ID} | Failed to sync discreet status after effect update.`, error);
      });
    });

    Hooks.on("deleteActiveEffect", (effect) => {
      moduleApi.combatStatusService.handleActiveEffectDeleted(effect).catch((error) => {
        console.error(`${MODULE_ID} | Failed to sync discreet status after effect deletion.`, error);
      });
    });
  }

  if (hasEnvironmentService) {
    const applyCurrentEnvironment = async () => {
      try {
        await moduleApi.environmentAutomationService.updateCurrentTargetEnvironment();
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to update Rebreya environment statuses.`, error);
      }
      return true;
    };

    Hooks.on("targetToken", (user) => {
      if (user?.id && user.id !== globalThis.game?.user?.id) {
        return true;
      }
      return applyCurrentEnvironment();
    });
    Hooks.on("controlToken", applyCurrentEnvironment);
  }

  const advanceSorcererCooldowns = (combat, previous, current) => {
    if (hasGroupedCombatPhases(combat)) return;
    if (!isActiveGmClient(globalThis.game) || combatTurnChangeDirection(previous, current) <= 0) {
      return;
    }
    moduleApi.sorcererAutomationService.handleCombatTurnChange(combat, current ?? {}, { direction: 1 }).catch((error) => {
      console.error(`${MODULE_ID} | Failed to update Sorcerer virtual-slot cooldowns.`, error);
    });
  };

  const onOrdinaryTurn = (combat, updateData, updateOptions) => {
    if (hasGroupedCombatPhases(combat)) return;
    if (hasRaceService) {
      try {
        moduleApi.raceAutomationService.handleCombatTurnChange(combat, updateData, updateOptions);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to handle combat turn race automation.`, error);
      }
    }

    if (Number(globalThis.game?.release?.generation) >= 14 && !isActiveGmClient(globalThis.game)) return;
    if (hasAttackService) {
      moduleApi.combatAttackService.handleCombatTurnChange(combat, updateData, updateOptions).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle combat turn reaction processing.`, error);
      });
    }

    if (hasFighterService) {
      const previous = updateOptions?.previous ?? updateData?.previous;
      if (previous?.turn != null) {
        moduleApi.fighterAutomationService.handleCombatTurnEnd(combat, previous).catch((error) => {
          console.error(`${MODULE_ID} | Failed to expire fighter turn effects.`, error);
        });
      }
      moduleApi.fighterAutomationService.handleCombatTurnChange(combat, updateData, updateOptions).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle combat turn fighter automation.`, error);
      });
    }

    if (hasRuneKnightService) {
      moduleApi.runeKnightAutomationService.handleCombatTurnChange(combat, updateData, updateOptions).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle Rune Knight turn-end automation.`, error);
      });
    }

    if (hasPaladinService) {
      moduleApi.paladinAutomationService.handleCombatTurnChange(combat, updateData, updateOptions).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle paladin turn automation.`, error);
      });
    }
  };
  if (Number(globalThis.game?.release?.generation) >= 14) {
    Hooks.on("combatTurnChange", (combat, previous, current) => {
      const direction = combatTurnChangeDirection(previous, current);
      if (direction > 0) onOrdinaryTurn(combat, { ...current, current, previous }, { direction, current, previous });
    });
  } else {
    Hooks.on("combatTurn", onOrdinaryTurn);
  }

  if (hasSorcererService) {
    Hooks.on("combatTurnChange", advanceSorcererCooldowns);
  }

  if (moduleApi.reactionQueueService) {
    for (const phase of ["ReactionFilter", "AttackRollComplete", "preTargetDamageApplication", "RollComplete", "preAbort"]) {
      Hooks.on(`midi-qol.${phase}`, (...args) => moduleApi.reactionQueueService.dispatchMidi?.(phase, ...args));
    }
  }

  if (hasAttackService) {
    for(const event of ["createChatMessage","updateChatMessage"])Hooks.on(event,message=>{
      moduleApi.combatAttackService.handleWeaponModAttackMessage?.(message)?.catch(error=>{
        console.error(`${MODULE_ID} | Weapon mod target resolution failed.`,error);
        globalThis.ui?.notifications?.warn?.(error.message);
      });
    });
    Hooks.on("preUpdateItem", (item, changed, options = {}) => {
      if (options?.recursive === false) {
        // Other connected clients also receive the replacement and may still use the old hook.
        if (options.isAdvancement === true) (options[MODULE_ID] ??= {}).firearmPropertySync = true;
        return;
      }
      moduleApi.combatAttackService.omitUnchangedFirearmPropertyOrder?.(item, changed);
    });
    Hooks.on("updateItem", (item, changed, options = {}) => {
      if (!options?.[MODULE_ID]?.whirlwindSync) {
        moduleApi.combatAttackService.repairWhirlwindActivities?.(item)?.catch(error => {
          console.error(`${MODULE_ID} | Failed to synchronize whirlwind activity.`, error);
        });
      }
      // Advancement sends the full Item source, including unchanged properties.
      if (options?.[MODULE_ID]?.firearmPropertySync === true
        || (options?.isAdvancement === true && options.recursive === false)) {
        return;
      }
      moduleApi.combatAttackService.synchronizeFirearmPropertyState(item, changed).catch((error) => {
        console.error(`${MODULE_ID} | Failed to synchronize firearm properties.`, error);
      });
    });

    const repairFirearmActor = (app) => {
      const actor = app?.actor ?? app?.document ?? null;
      moduleApi.combatAttackService.repairWhirlwindActivities?.(actor)?.catch(error => console.error(`${MODULE_ID} | Whirlwind repair failed.`, error));
      moduleApi.combatAttackService.repairFirearmActivities(actor).catch((error) => {
        console.error(`${MODULE_ID} | Failed to repair firearm activities.`, error);
      });
    };
    const repairFirearmItem = (app) => {
      const item = app?.document ?? app?.item ?? null;
      moduleApi.combatAttackService.repairWhirlwindActivities?.(item)?.catch(error => console.error(`${MODULE_ID} | Whirlwind repair failed.`, error));
      moduleApi.combatAttackService.repairFirearmActivities(item).catch((error) => {
        console.error(`${MODULE_ID} | Failed to repair firearm item activities.`, error);
      });
    };

    for (const hookName of [
      "renderActorSheet",
      "renderActorSheet5eCharacter2",
      "renderActorSheet5eCharacter",
      "renderCharacterActorSheet"
    ]) {
      Hooks.on(hookName, repairFirearmActor);
    }
    for (const hookName of [
      "renderItemSheet",
      "renderItemSheet5e"
    ]) {
      Hooks.on(hookName, repairFirearmItem);
    }

    Hooks.on("midi-qol.preTargetingV2", ({ workflow, usage, message }) => {
      return moduleApi.combatAttackService.prepareWhirlwindUse(workflow.activity, usage, message);
    });

    Hooks.on("dnd5e.preUseActivity", (activity, usageConfig, dialogConfig, messageConfig) => {
      try {
        const continuePreUse = () => {
          if (
            hasPerformerService
            && moduleApi.performerAutomationService.applyDnd5ePreUseActivity(
              activity,
              usageConfig,
              dialogConfig,
              messageConfig
            ) === false
          ) {
            return false;
          }

          if (
            hasSorcererService
            && moduleApi.sorcererAutomationService.deferDnd5ePreUseActivity(
              activity,
              usageConfig,
              dialogConfig,
              messageConfig
            ) === false
          ) {
            return false;
          }

          if (hasSorcererService && !hasSpellService) {
            completeSorcererReactionCheckWhenNoSpellService(usageConfig);
          }

          if (
            hasSpellService
            && moduleApi.spellAutomationService.deferDnd5ePreUseActivity(
              activity,
              usageConfig,
              dialogConfig,
              messageConfig
            ) === false
          ) {
            return false;
          }

          if (
            hasSorcererService
            && moduleApi.sorcererAutomationService.finalizeDnd5ePreUseActivity(
              activity,
              usageConfig,
              dialogConfig,
              messageConfig
            ) === false
          ) {
            return false;
          }

          return moduleApi.combatAttackService.applyDnd5ePreUseActivity(
            activity,
            usageConfig,
            dialogConfig,
            messageConfig
          );
        };

        return continuePreUse();
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply pre-use activity automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.preRollAttack", (rollConfig, dialogConfig, messageConfig) => {
      try {
        if (hasEnvironmentService) {
          moduleApi.environmentAutomationService.applyDnd5eAttackRollConfig(
            rollConfig,
            dialogConfig,
            messageConfig
          ).catch((error) => {
            console.error(`${MODULE_ID} | Failed to update Rebreya environment before attack roll.`, error);
          });
        }

        if (hasRaceService) {
          moduleApi.raceAutomationService.applyDnd5eAttackRollConfig(
            rollConfig,
            dialogConfig,
            messageConfig
          );
        }

        return moduleApi.combatAttackService.applyDnd5eAttackRollConfig(
          rollConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply attack roll automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.preRollDamage", (rollConfig, dialogConfig, messageConfig) => {
      try {
        const result = moduleApi.combatAttackService.applyDnd5eDamageRollConfig(
          rollConfig,
          dialogConfig,
          messageConfig
        );
        if (hasSorcererService) {
          moduleApi.sorcererAutomationService.applyDnd5ePreRollDamage(
            rollConfig,
            dialogConfig,
            messageConfig
          );
        }
        return result;
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply damage roll automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.preApplyDamage", (actor, amount, updates, options) => {
      moduleApi.combatAttackService.captureMidiDeadlyDamage?.(actor, amount, updates, options);
    });

    Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
      try {
        return moduleApi.combatAttackService.applyDnd5eApplyDamage(
          actor,
          amount,
          options
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply post-damage automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.rollAttack", (rolls, context) => {
      try {
        const result = moduleApi.combatAttackService.applyDnd5ePostAttackRoll(
          rolls,
          context
        );
        if (hasAttackRollBoostService) {
          moduleApi.attackRollBoostService.applyDnd5eRollAttack(rolls, context).catch((error) => {
            console.error(`${MODULE_ID} | Failed to apply dnd5e attack roll boost automation.`, error);
          });
        }
        if (hasSorcererService) {
          moduleApi.sorcererAutomationService.applyDnd5ePostAttackRoll(rolls, context).catch((error) => {
            console.error(`${MODULE_ID} | Failed to apply Sorcerer seeking spell automation.`, error);
          });
        }
        if (hasEnvironmentService) {
          moduleApi.environmentAutomationService.applyDnd5eAttackRollConfig(context).catch((error) => {
            console.error(`${MODULE_ID} | Failed to update Rebreya environment after attack roll.`, error);
          });
        }
        if (hasPerformerService) {
          moduleApi.performerAutomationService.applyDnd5eD20Roll(rolls, context, "attack").catch((error) => {
            console.error(`${MODULE_ID} | Failed to consume performer d20 effect after attack roll.`, error);
          });
        }
        return result;
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to capture post-attack roll automation.`, error);
        return true;
      }
    });

    Hooks.on("midi-qol.hitsChecked", async (workflow) => {
      try {
        if(moduleApi.combatAttackService.canRollFirearmDamage?.(workflow)===false)return true;
        if (hasAttackRollBoostService) {
          await moduleApi.attackRollBoostService.applyMidiHitsChecked(workflow);
        }
        return moduleApi.combatAttackService.applyMidiHitsChecked(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply MIDI hit-check automation.`, error);
        return true;
      }
    });

    Hooks.on("midi-qol.RollComplete", (workflow) => {
      try {
        return moduleApi.combatAttackService.applyMidiRollComplete(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply MIDI roll-complete automation.`, error);
        return true;
      }
    });
  }

  if (!hasAttackService && hasEnvironmentService) {
    Hooks.on("dnd5e.preRollAttack", async (rollConfig, dialogConfig, messageConfig) => {
      try {
        await moduleApi.environmentAutomationService.applyDnd5eAttackRollConfig(
          rollConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to update Rebreya environment before attack roll.`, error);
      }
      return true;
    });

  }

  if (hasSorcererService) {
    for (const hookName of ["renderApplicationV2", "renderDialogV2"]) {
      Hooks.on(hookName, (...args) => {
        try {
          moduleApi.sorcererAutomationService.bindSorcererCastDialogControls?.(...args);
        }
        catch (error) {
          console.error(`${MODULE_ID} | Failed to bind Sorcerer cast dialog controls.`, error);
        }
      });
    }

    Hooks.on("dnd5e.preRollSavingThrow", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.sorcererAutomationService.applyDnd5ePreRollSavingThrow(
          rollConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Sorcerer save-roll automation.`, error);
        return true;
      }
    });

    if (!hasAttackService) {
      Hooks.on("dnd5e.rollAttack", (rolls, context) => {
        moduleApi.sorcererAutomationService.applyDnd5ePostAttackRoll(rolls, context).catch((error) => {
          console.error(`${MODULE_ID} | Failed to apply Sorcerer seeking spell automation.`, error);
        });
        return true;
      });
    }

    if (!hasAttackService) {
      Hooks.on("dnd5e.preRollDamage", (rollConfig, dialogConfig, messageConfig) => {
        try {
          return moduleApi.sorcererAutomationService.applyDnd5ePreRollDamage(
            rollConfig,
            dialogConfig,
            messageConfig
          );
        }
        catch (error) {
          console.error(`${MODULE_ID} | Failed to apply Sorcerer pre-damage automation.`, error);
          return true;
        }
      });
    }

    Hooks.on("dnd5e.postCreateUsageMessage", (activity, message) => {
      try {
        return moduleApi.sorcererAutomationService.handleDnd5ePostCreateUsageMessage(activity, message);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to capture Sorcerer save overrides.`, error);
        return true;
      }
    });
  }

  if (hasSorcererService || hasElementalAdeptService) {
    Hooks.on("dnd5e.rollDamage", (rolls, context) => {
      let completion = Promise.resolve();
      if (hasSorcererService) {
        completion = completion.then(() => moduleApi.sorcererAutomationService.applyDnd5ePostDamageRoll(rolls, context))
          .catch((error) => {
            console.error(`${MODULE_ID} | Failed to apply Sorcerer empowered spell automation.`, error);
          });
      }
      if (hasElementalAdeptService) {
        completion = completion.then(() => moduleApi.elementalAdeptAutomationService.applyDnd5ePostDamageRoll(rolls, context))
          .catch((error) => {
            console.error(`${MODULE_ID} | Failed to apply Elemental Adept post-damage automation.`, error);
          });
      }
      return completion.then(() => true);
    });
  }

  if (!hasAttackService && (hasSorcererService || hasSpellService)) {
    Hooks.on("dnd5e.preUseActivity", (activity, usageConfig, dialogConfig, messageConfig) => {
      try {
        if (
          hasSorcererService
          && moduleApi.sorcererAutomationService.deferDnd5ePreUseActivity(
            activity,
            usageConfig,
            dialogConfig,
            messageConfig
          ) === false
        ) {
          return false;
        }

        if (hasSorcererService && !hasSpellService) {
          completeSorcererReactionCheckWhenNoSpellService(usageConfig);
        }

        if (
          hasSpellService
          && moduleApi.spellAutomationService.deferDnd5ePreUseActivity(
            activity,
            usageConfig,
            dialogConfig,
            messageConfig
          ) === false
        ) {
          return false;
        }

        if (
          hasSorcererService
          && moduleApi.sorcererAutomationService.finalizeDnd5ePreUseActivity(
            activity,
            usageConfig,
            dialogConfig,
            messageConfig
          ) === false
        ) {
          return false;
        }

        return true;
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply spell reaction automation.`, error);
        return true;
      }
    });
  }

  if (hasSpellService) {
    const repairCounterspellItems = (document, options = {}) => {
      if (options?.rebreyaRepair === true) {
        return;
      }
      moduleApi.spellAutomationService.repairCounterspellItems(document).catch((error) => {
        console.error(`${MODULE_ID} | Failed to repair Counterspell activities.`, error);
      });
    };

    for (const hookName of CHARACTER_SHEET_RENDER_HOOKS) {
      Hooks.on(hookName, (app) => {
        repairCounterspellItems(app?.actor ?? app?.document);
      });
    }
    Hooks.on("createItem", (item, options) => repairCounterspellItems(item, options));
    Hooks.on("updateItem", (item, _changes, options) => repairCounterspellItems(item, options));

    Hooks.on("midi-qol.preItemRoll", async (workflow) => {
      try {
        return await moduleApi.spellAutomationService.applyMidiWorkflow(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply MIDI spell reaction automation.`, error);
        return true;
      }
    });
  }

  if (hasEnvironmentService) {
    Hooks.on("midi-qol.preAttackRoll", async (workflow) => {
      try {
        await moduleApi.environmentAutomationService.applyMidiPreAttackRoll(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to update Rebreya environment before MIDI attack roll.`, error);
      }
      return true;
    });
  }

  if (!hasAttackService && hasPerformerService) {
    Hooks.on("dnd5e.preUseActivity", (activity, usageConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.performerAutomationService.applyDnd5ePreUseActivity(
          activity,
          usageConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply performer pre-use automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.rollAttack", (rolls, context) => {
      moduleApi.performerAutomationService.applyDnd5eD20Roll(rolls, context, "attack").catch((error) => {
        console.error(`${MODULE_ID} | Failed to consume performer d20 effect after attack roll.`, error);
      });
      return true;
    });
  }

  if (!hasAttackService && hasAttackRollBoostService) {
    Hooks.on("midi-qol.hitsChecked", async (workflow) => {
      try {
        return await moduleApi.attackRollBoostService.applyMidiHitsChecked(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply attack roll boost automation.`, error);
        return true;
      }
    });
  }

  if (hasPerformerService) {
    Hooks.on("dnd5e.preRollD20Test", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.performerAutomationService.applyDnd5ePreRollD20Test(
          rollConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply performer d20 modifier before roll.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.performerAutomationService.applyDnd5ePostUseActivity(
        activity,
        usageConfig,
        results
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply performer activity automation.`, error);
      });
      return true;
    });

    Hooks.on("dnd5e.rollSkill", (rolls, context) => {
      moduleApi.performerAutomationService.applyDnd5eD20Roll(rolls, context, "skill").catch((error) => {
        console.error(`${MODULE_ID} | Failed to consume performer d20 effect after skill roll.`, error);
      });
    });

    Hooks.on("dnd5e.rollToolCheck", (rolls, context) => {
      moduleApi.performerAutomationService.applyDnd5eD20Roll(rolls, context, "tool").catch((error) => {
        console.error(`${MODULE_ID} | Failed to consume performer d20 effect after tool roll.`, error);
      });
    });

    Hooks.on("dnd5e.rollAbilityCheck", (rolls, context) => {
      moduleApi.performerAutomationService.applyDnd5eD20Roll(rolls, context, "ability").catch((error) => {
        console.error(`${MODULE_ID} | Failed to consume performer d20 effect after ability roll.`, error);
      });
    });

    Hooks.on("dnd5e.rollSavingThrow", (rolls, context) => {
      moduleApi.performerAutomationService.applyDnd5eD20Roll(rolls, context, "save").catch((error) => {
        console.error(`${MODULE_ID} | Failed to consume performer d20 effect after saving throw.`, error);
      });
    });

  }

  if (hasBardicInspirationCompatService) {
    const bard = moduleApi.bardicInspirationCompatService;
    const runFlourish = async (method, ...args) => {
      try { return await bard[method]?.(...args) ?? true; }
      catch (error) {
        console.error(`${MODULE_ID} | Blade Flourish failed.`, error);
        globalThis.ui?.notifications?.warn?.(error.message);
        return true;
      }
    };
    Hooks.on("midi-qol.preAttackRoll", workflow => runFlourish("applyMidiBladeFlourishPreAttack", workflow));
    Hooks.on("midi-qol.DamageRollComplete", workflow => runFlourish("applyMidiBladeFlourishDamage", workflow));
    Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => bard.applyBladeFlourishPreCalculateDamage?.(actor, damages, options) ?? true);
    Hooks.on("updateCombat", (combat, changes, options) => {
      if (options?.turnEvents === false && options[MODULE_ID]?.groupedNative === true) return true;
      return Object.hasOwn(changes ?? {}, "round") || Object.hasOwn(changes ?? {}, "turn")
        ? runFlourish("handleBladeFlourishCombatTurn", combat) : true;
    });
    Hooks.on("deleteCombat", combat => runFlourish("handleBladeFlourishCombatEnd", combat));
    Hooks.on("deleteCombatant", combatant => runFlourish("handleBladeFlourishCombatantRemoved", combatant));
    const reconcileFlourish = scene => {
      if (!isActiveGmClient(globalThis.game)) return true;
      const actors = [...(globalThis.game?.actors?.contents ?? []), ...(scene?.tokens?.contents ?? []).map(token => token.actor)].filter(Boolean);
      return runFlourish("reconcileBladeFlourishEffects", actors);
    };
    Hooks.on("canvasReady", canvas => reconcileFlourish(canvas?.scene ?? canvas));
    Hooks.on("userConnected", () => reconcileFlourish(globalThis.canvas?.scene));
    void reconcileFlourish(globalThis.canvas?.scene);
    for (const hook of ["dnd5e.preUseActivity", "dnd5e.preActivityConsumption"]) {
      Hooks.on(hook, (activity, usageConfig) => moduleApi.bardicInspirationCompatService.applyDnd5ePreUseActivity(activity, usageConfig));
    }
    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.bardicInspirationCompatService.applyDnd5ePostUseActivity(
        activity,
        usageConfig,
        results
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to synchronize bardic inspiration compatibility.`, error);
        globalThis.ui?.notifications?.warn(error.message);
      });
      return true;
    });
  }

  if (hasRaceService) {
    const handleRaceConfigurationError = (error) => {
      console.error(`${MODULE_ID} | Failed to configure an owned race item.`, error);
    };
    Hooks.on("createItem", (item, options, userId) => {
      moduleApi.raceAutomationService.handleCreatedItem(item, options, userId).catch(handleRaceConfigurationError);
    });
    for (const hookName of CHARACTER_SHEET_RENDER_HOOKS) {
      Hooks.on(hookName, (app) => {
        const actor = app?.actor ?? app?.document ?? null;
        moduleApi.raceAutomationService.repairActor(actor).catch(handleRaceConfigurationError);
      });
    }

    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.raceAutomationService.applyDnd5ePostUseActivity(
        activity,
        usageConfig,
        results
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply race activity automation.`, error);
      });
      return true;
    });

    Hooks.on("dnd5e.preApplyDamage", (actor, amount, updates, options) => {
      try {
        return moduleApi.raceAutomationService.applyDnd5ePreApplyDamage(
          actor,
          amount,
          updates,
          options
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply race pre-damage automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
      moduleApi.raceAutomationService.applyDnd5eApplyDamage(
        actor,
        amount,
        options
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply race post-damage automation.`, error);
      });
      return true;
    });

    Hooks.on("dnd5e.rollSkill", (rolls, context) => {
      moduleApi.raceAutomationService.handleSkillRoll(rolls, context).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply race skill roll automation.`, error);
      });
    });

    Hooks.on("dnd5e.rollToolCheck", (rolls, context) => {
      moduleApi.raceAutomationService.handleToolRoll(rolls, context).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply race tool roll automation.`, error);
      });
    });

    Hooks.on("dnd5e.rollAbilityCheck", (rolls, context) => {
      moduleApi.raceAutomationService.handleAbilityCheckRoll(rolls, context).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply race ability roll automation.`, error);
      });
    });

    Hooks.on("dnd5e.rollSavingThrow", (rolls, context) => {
      moduleApi.raceAutomationService.handleSavingThrowRoll(rolls, context).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply race save roll automation.`, error);
      });
    });

    Hooks.on("dnd5e.preLongRest", (actor, config) => {
      try {
        return moduleApi.raceAutomationService.applyDnd5ePreLongRest(actor, config);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply race pre-rest automation.`, error);
        return true;
      }
    });

    Hooks.on("dnd5e.determineOccupiedGridSpaceBlocking", (gridSpace, token, options, found) => {
      try {
        moduleApi.raceAutomationService.handleMovementBlocking(gridSpace, token, options, found);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply race movement automation.`, error);
      }
    });

    Hooks.on("midi-qol.RollComplete", (workflow) => {
      moduleApi.raceAutomationService.applyMidiRollComplete(workflow).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply MIDI race automation.`, error);
      });
      return true;
    });

    Hooks.on("midi-qol.preDamageRoll", async (workflow, activity, config) => {
      try {
        return await moduleApi.raceAutomationService.applyMidiPreDamageRoll(workflow, activity, config);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to prepare MIDI race damage.`, error);
        return true;
      }
    });
  }

  if (hasFighterService) {
    Hooks.on("dnd5e.preUseActivity", (activity, usageConfig) => (
      moduleApi.fighterAutomationService.prepareDnd5eManeuverUse(activity, usageConfig)
    ));
    Hooks.on("deleteItem", (item, _options, userId) => {
      moduleApi.fighterAutomationService.handleDominanceItemChange(item, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to synchronize the fighter dominance pool.`, error);
      });
    });
    Hooks.on("createItem", (item, options, userId) => {
      moduleApi.fighterAutomationService.handleCreatedItem(item, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle fighter starting equipment.`, error);
      });
    });

    const repairFighterActor = (app) => {
      const actor = app?.actor ?? app?.document ?? null;
      moduleApi.fighterAutomationService.repairActor(actor).catch((error) => {
        console.error(`${MODULE_ID} | Failed to repair fighter actor items.`, error);
      });
    };

    for (const hookName of [
      "renderActorSheet",
      "renderActorSheet5eCharacter2",
      "renderActorSheet5eCharacter",
      "renderCharacterActorSheet"
    ]) {
      Hooks.on(hookName, repairFighterActor);
    }

    Hooks.on("combatTurnChange", (combat, previous, current) => {
      if (Number(globalThis.game?.release?.generation) >= 14 && combatTurnChangeDirection(previous, current) > 0) return;
      if (hasGroupedCombatPhases(combat)) return;
      void previous;
      moduleApi.fighterAutomationService.handleCombatTurnChange(combat, current ?? {}).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle combat turn-change fighter automation.`, error);
      });
    });

    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.fighterAutomationService.applyDnd5ePostUseActivity(
        activity,
        usageConfig,
        results
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply fighter activity automation.`, error);
      });
      return true;
    });

    Hooks.on("dnd5e.applyDamage", (actor, amount, options) => {
      moduleApi.fighterAutomationService.applyDnd5eApplyDamage(
        actor,
        amount,
        options
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply fighter healing automation.`, error);
      });
      return true;
    });

    const captureFighterAttack = (workflow) => {
      try {
        return moduleApi.fighterAutomationService.applyMidiRollComplete(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to capture fighter MIDI workflow.`, error);
        return true;
      }
    };
    Hooks.on("midi-qol.AttackRollComplete", captureFighterAttack);
    Hooks.on("midi-qol.RollComplete", captureFighterAttack);
    Hooks.on("midi-qol.preDamageRollComplete", async (workflow) => {
      try {
        await moduleApi.fighterAutomationService.applyMidiManeuverDamage(workflow);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply fighter maneuver damage.`, error);
      }
      return true;
    });
  }

  if (hasSorcererService) {
    const repairSorcererActor = (app) => {
      const actor = app?.actor ?? app?.document ?? null;
      moduleApi.sorcererAutomationService.repairActor(actor).catch((error) => {
        console.error(`${MODULE_ID} | Failed to repair Sorcerer actor items.`, error);
      });
    };

    for (const hookName of [
      "renderActorSheet",
      "renderActorSheet5eCharacter2",
      "renderActorSheet5eCharacter",
      "renderCharacterActorSheet"
    ]) {
      Hooks.on(hookName, repairSorcererActor);
    }

    Hooks.on("createItem", (item, options, userId) => {
      moduleApi.sorcererAutomationService.handleCreatedItem(item, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to process Sorcerer item creation.`, error);
      });
    });

    Hooks.on("updateItem", (item, changed, options, userId) => {
      moduleApi.sorcererAutomationService.handleUpdatedItem(item, changed, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to synchronize Sorcery Points after class update.`, error);
      });
    });

  }

  if (hasElementalAdeptService) {
    const repairElementalAdeptActor = (app) => {
      const actor = app?.actor ?? app?.document ?? null;
      moduleApi.elementalAdeptAutomationService.repairActor(actor).catch((error) => {
        console.error(`${MODULE_ID} | Failed to repair Elemental Adept items.`, error);
      });
    };

    for (const hookName of [
      "renderActorSheet",
      "renderActorSheet5eCharacter2",
      "renderActorSheet5eCharacter",
      "renderCharacterActorSheet"
    ]) {
      Hooks.on(hookName, repairElementalAdeptActor);
    }

    Hooks.on("createItem", (item, options, userId) => {
      moduleApi.elementalAdeptAutomationService.handleCreatedItem(item, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to process Elemental Adept item creation.`, error);
      });
    });

    Hooks.on("updateItem", (item, changed, options, userId) => {
      moduleApi.elementalAdeptAutomationService.handleUpdatedItem(item, changed, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to process Elemental Adept item update.`, error);
      });
    });

    Hooks.on("midi-qol.dnd5ePreCalculateDamage", (actor, damages, options) => {
      try {
        moduleApi.elementalAdeptAutomationService.applyMidiPreCalculateDamage(actor, damages, options);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Elemental Adept Midi-QOL damage bypass.`, error);
      }
      return true;
    });

    Hooks.on("dnd5e.preCalculateDamage", (actor, damages, options) => {
      try {
        moduleApi.elementalAdeptAutomationService.applyDnd5ePreCalculateDamage(actor, damages, options);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply Elemental Adept native damage bypass.`, error);
      }
      return true;
    });
  }

  if (hasPaladinService) {
    Hooks.on("createItem", (item, options, userId) => {
      moduleApi.paladinAutomationService.handleCreatedItem(item, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle paladin initial spell preparation.`, error);
      });
    });

    Hooks.on("updateItem", (item, changed, options, userId) => {
      moduleApi.paladinAutomationService.handleUpdatedItem(item, changed, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle paladin level item update.`, error);
      });
    });

    Hooks.on("updateActor", (actor, changed, options, userId) => {
      moduleApi.paladinAutomationService.handleActorUpdated(actor, changed, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle paladin actor level update.`, error);
      });
    });

    Hooks.on("dnd5e.postUseActivity", (activity, usageConfig, results) => {
      moduleApi.paladinAutomationService.applyDnd5ePostUseActivity(
        activity,
        usageConfig,
        results
      ).catch((error) => {
        console.error(`${MODULE_ID} | Failed to apply paladin activity automation.`, error);
      });
      return true;
    });

    Hooks.on("dnd5e.preRollD20Test", (rollConfig, dialogConfig, messageConfig) => {
      try {
        return moduleApi.paladinAutomationService.applyDnd5ePreRollD20Test(
          rollConfig,
          dialogConfig,
          messageConfig
        );
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply paladin d20 automation.`, error);
        return true;
      }
    });

    Hooks.on("midi-qol.preDamageRoll", async (workflow, activity, config, dialog, message) => {
      try {
        return await moduleApi.paladinAutomationService.applyMidiPreDamageRoll(workflow, activity, config, dialog, message);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply paladin MIDI pre-damage automation.`, error);
        return true;
      }
    });
  }

  if (hasPaladinDogmaService) {
    Hooks.on("createItem", (item, options, userId) => {
      moduleApi.paladinDogmaAutomationService.handleCreatedItem(item, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle paladin dogma item creation.`, error);
      });
    });

    Hooks.on("updateItem", (item, changed, options, userId) => {
      moduleApi.paladinDogmaAutomationService.handleUpdatedItem(item, changed, options, userId).catch((error) => {
        console.error(`${MODULE_ID} | Failed to handle paladin dogma item update.`, error);
      });
    });
  }

  if (hasRogueService) {
    Hooks.on("midi-qol.preDamageRoll", async (workflow, activity, config, dialog, message) => {
      try {
        return await moduleApi.rogueAutomationService.applyMidiPreDamageRoll(workflow, activity, config, dialog, message);
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to apply rogue MIDI pre-damage automation.`, error);
        return true;
      }
    });
  }
  if (hasAttackService) {
    Hooks.on("midi-qol.preDamageRoll", (workflow, _activity, config) => moduleApi.combatAttackService.prepareWhirlwindExtraDamage(workflow, config));
  }
}
