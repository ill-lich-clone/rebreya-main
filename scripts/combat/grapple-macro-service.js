import { MODULE_ID } from "../constants.js";
import { isActiveGmClient as defaultIsActiveGmClient } from "../infrastructure/foundry/active-gm.js";

export const GRAPPLE_FOLDER_NAME = "Ребрея";
export const GRAPPLE_FOLDER_SOURCE_ID = "grapple-macro-folder";
export const GRAPPLE_MACRO_SOURCE_ID = "grapple-macro";
export const MOVE_GRAPPLED_MACRO_SOURCE_ID = "move-grappled-macro";
export const DISARM_MACRO_SOURCE_ID = "disarm-macro";
export const TWISTED_MACRO_SOURCE_ID = "twisted-macro";
export const TREAT_WOUNDS_MACRO_SOURCE_ID = "treat-wounds-macro";
export const CREATURE_SIZE_MACRO_SOURCE_ID = "resize-creature-macro";
export const START_COMBAT_MACRO_SOURCE_ID = "start-combat-macro";
export const END_COMBAT_TURN_MACRO_SOURCE_ID = "end-combat-turn-macro";
export const DECAYING_RECOVERY_MACRO_SOURCE_ID = "decaying-recovery-macro";
export const MOUNTED_MACRO_SOURCE_ID = "mounted-toggle-macro";
export const ABSORB_SAND_MACRO_SOURCE_ID = "absorb-sand-macro";
const SPELL_RING_MACRO_SOURCE_ID = "spell-storing-ring-macro";
const CURSE_EATER_MACRO_SOURCE_ID = "curse-eater-macro";

const MANAGED_FLAG = "managed";
const SOURCE_ID_FLAG = "sourceId";

function documents(collection) {
  if (Array.isArray(collection?.contents)) return collection.contents;
  if (Array.isArray(collection)) return collection;
  if (typeof collection?.values === "function") return Array.from(collection.values());
  if (collection && typeof collection[Symbol.iterator] === "function") return Array.from(collection);
  return [];
}

function documentId(document) {
  return String(document?.id ?? document?._id ?? "").trim();
}

function documentFlag(document, key) {
  if (typeof document?.getFlag === "function") return document.getFlag(MODULE_ID, key);
  return document?.flags?.[MODULE_ID]?.[key];
}

function managedFlags(sourceId) {
  return { [MODULE_ID]: { [MANAGED_FLAG]: true, [SOURCE_ID_FLAG]: sourceId } };
}

function managedFlagsSnapshot(document) {
  return {
    [MODULE_ID]: {
      [MANAGED_FLAG]: documentFlag(document, MANAGED_FLAG),
      [SOURCE_ID_FLAG]: documentFlag(document, SOURCE_ID_FLAG)
    }
  };
}

function findManaged(collection, sourceId) {
  return documents(collection).find((document) => (
    String(documentFlag(document, SOURCE_ID_FLAG) ?? "").trim() === sourceId
  )) ?? null;
}

function equalData(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function observerLevel() {
  return globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 1;
}

function macroData({ name, command, sourceId, folderId, observerOwnershipLevel }) {
  return {
    name,
    type: "script",
    scope: "global",
    command,
    folder: String(folderId ?? "").trim(),
    ownership: { default: observerOwnershipLevel ?? observerLevel() },
    flags: managedFlags(sourceId)
  };
}

export function buildGrappleMacroData(folderId, options = {}) {
  return macroData({
    name: "Захват",
    command: "await game.rebreyaMain?.toggleGrapple?.();",
    sourceId: GRAPPLE_MACRO_SOURCE_ID,
    folderId,
    observerOwnershipLevel: options.observerOwnershipLevel
  });
}

export function buildMoveGrappledMacroData(folderId, options = {}) {
  return macroData({
    name: "Переместить схваченного",
    command: "await game.rebreyaMain?.moveGrappled?.();",
    sourceId: MOVE_GRAPPLED_MACRO_SOURCE_ID,
    folderId,
    observerOwnershipLevel: options.observerOwnershipLevel
  });
}

export function buildDisarmMacroData(folderId, options = {}) {
  return macroData({ name: "Обезоруживание", command: "await game.rebreyaMain?.disarm?.();",
    sourceId: DISARM_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

export function buildTwistedMacroData(folderId, options = {}) {
  return macroData({ name: "Скрученный", command: "await game.rebreyaMain?.applyTwisted?.();",
    sourceId: TWISTED_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

function buildManagedFolderData() {
  return {
    name: GRAPPLE_FOLDER_NAME,
    type: "Macro",
    flags: managedFlags(GRAPPLE_FOLDER_SOURCE_ID)
  };
}

export function buildTreatWoundsMacroData(folderId, options = {}) {
    return macroData({ name: "Перевязка ран", command: "try { await game.rebreyaMain?.treatWounds?.(); } catch (error) { if (error?.code !== 'invalid-tokens') throw error; }",
    sourceId: TREAT_WOUNDS_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

function folderSnapshot(folder) {
  return {
    name: folder?.name,
    type: folder?.type,
    flags: managedFlagsSnapshot(folder)
  };
}

export function buildCreatureSizeMacroData(folderId, options = {}) {
  return macroData({ name: "Изменить размер", command: "await game.rebreyaMain?.resizeCreature?.();",
    sourceId: CREATURE_SIZE_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

export function buildStartCombatMacroData(folderId, options = {}) {
  return macroData({ name: "Начать сражение", command: "await game.rebreyaMain?.startCombatFromSelection?.();",
    sourceId: START_COMBAT_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

export function buildEndCombatTurnMacroData(folderId, options = {}) {
  return macroData({ name: "Закончить ход", command: "await game.rebreyaMain?.endCombatTurn?.();",
    sourceId: END_COMBAT_TURN_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

export function buildDecayingRecoveryMacroData(folderId, options = {}) {
  return macroData({ name: "Уменьшить затихающий урон", command: "await game.rebreyaMain?.recoverDecayingDamage?.();",
    sourceId: DECAYING_RECOVERY_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

export function buildMountedMacroData(folderId, options = {}) {
  return macroData({ name: "Верхом", command: "await game.rebreyaMain?.toggleMounted?.();",
    sourceId: MOUNTED_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

export function buildAbsorbSandMacroData(folderId, options = {}) {
  return macroData({ name: "Поглотить песок", command: "await game.rebreyaMain?.absorbSandFromSelection?.();",
    sourceId: ABSORB_SAND_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: options.observerOwnershipLevel });
}

function macroSnapshot(macro) {
  return {
    name: macro?.name,
    type: macro?.type,
    scope: macro?.scope,
    command: macro?.command,
    folder: String(macro?.folder?.id ?? macro?.folder ?? "").trim(),
    ownership: { default: macro?.ownership?.default },
    flags: managedFlagsSnapshot(macro)
  };
}

function reusableFolderSort(left, right) {
  const leftTime = Number(left?._stats?.createdTime);
  const rightTime = Number(right?._stats?.createdTime);
  const normalizedLeft = Number.isFinite(leftTime) ? leftTime : Number.POSITIVE_INFINITY;
  const normalizedRight = Number.isFinite(rightTime) ? rightTime : Number.POSITIVE_INFINITY;
  return normalizedLeft - normalizedRight || documentId(left).localeCompare(documentId(right));
}

export class GrappleMacroService {
  #folderProvider;
  #gameProvider;
  #isActiveGmClient;
  #macroProvider;
  #observerOwnershipLevel;

  constructor({
    gameProvider = () => globalThis.game,
    folderProvider = () => globalThis.Folder,
    macroProvider = () => globalThis.Macro,
    isActiveGmClient = defaultIsActiveGmClient,
    observerOwnershipLevel = observerLevel()
  } = {}) {
    this.#gameProvider = gameProvider;
    this.#folderProvider = folderProvider;
    this.#macroProvider = macroProvider;
    this.#isActiveGmClient = isActiveGmClient;
    this.#observerOwnershipLevel = observerOwnershipLevel;
  }

  async syncManagedDocuments() {
    const game = this.#gameProvider();
    if (!this.#isActiveGmClient(game)) {
      return { skipped: true, folder: null, macros: [] };
    }

    const folder = await this.#syncFolder(game);
    const folderId = documentId(folder);
    if (!folderId) throw new Error("Grapple macro folder has no id");
    const macros = [
      await this.#syncMacro(game, CURSE_EATER_MACRO_SOURCE_ID, macroData({
        name: "Пожиратель проклятий", command: "await game.rebreyaMain?.openCurseEater?.();",
        sourceId: CURSE_EATER_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, SPELL_RING_MACRO_SOURCE_ID, macroData({
        name: "Кольцо хранения заклинаний", command: "await game.rebreyaMain?.openSpellStoringRing?.();",
        sourceId: SPELL_RING_MACRO_SOURCE_ID, folderId, observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, ABSORB_SAND_MACRO_SOURCE_ID, buildAbsorbSandMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, DECAYING_RECOVERY_MACRO_SOURCE_ID, buildDecayingRecoveryMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, GRAPPLE_MACRO_SOURCE_ID, buildGrappleMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, MOVE_GRAPPLED_MACRO_SOURCE_ID, buildMoveGrappledMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, DISARM_MACRO_SOURCE_ID, buildDisarmMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, TWISTED_MACRO_SOURCE_ID, buildTwistedMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, TREAT_WOUNDS_MACRO_SOURCE_ID, buildTreatWoundsMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, CREATURE_SIZE_MACRO_SOURCE_ID, buildCreatureSizeMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, MOUNTED_MACRO_SOURCE_ID, buildMountedMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, START_COMBAT_MACRO_SOURCE_ID, buildStartCombatMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      })),
      await this.#syncMacro(game, END_COMBAT_TURN_MACRO_SOURCE_ID, buildEndCombatTurnMacroData(folderId, {
        observerOwnershipLevel: this.#observerOwnershipLevel
      }))
    ];
    return { skipped: false, folder, macros };
  }

  async #syncFolder(game) {
    const update = buildManagedFolderData();
    const managed = findManaged(game?.folders, GRAPPLE_FOLDER_SOURCE_ID);
    if (managed) {
      if (!equalData(folderSnapshot(managed), update)) {
        if (typeof managed.update !== "function") throw new TypeError("Managed grapple macro folder cannot be updated");
        await managed.update(update);
      }
      return managed;
    }

    const reusable = documents(game?.folders)
      .filter((folder) => folder?.type === "Macro" && folder?.name === GRAPPLE_FOLDER_NAME)
      .sort(reusableFolderSort)[0];
    if (reusable) return reusable;

    const Folder = this.#folderProvider();
    if (typeof Folder?.create !== "function") throw new TypeError("Folder.create is required to create grapple macros");
    return Folder.create(update);
  }

  async #syncMacro(game, sourceId, update) {
    const managed = findManaged(game?.macros, sourceId);
    if (!managed) {
      const Macro = this.#macroProvider();
      if (typeof Macro?.create !== "function") throw new TypeError("Macro.create is required to create grapple macros");
      return Macro.create(update);
    }
    if (!equalData(macroSnapshot(managed), update)) {
      if (typeof managed.update !== "function") throw new TypeError("Managed grapple macro cannot be updated");
      await managed.update(update);
    }
    return managed;
  }
}
