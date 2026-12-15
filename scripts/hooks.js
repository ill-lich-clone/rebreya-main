import { MODULE_ID, SETTINGS_KEYS } from "./constants.js";
import { registerPlayerHeroicInspirationHooks } from "./integrations/player-heroic-inspiration.js?v=1.5.54";

import { isNativeStorageObject } from "./data/storage-object-kind.js?v=1.5.19";
import { PanelToolRegistry } from "./ui/panel-tool-registry.js";
import { changesUserAccess } from "./infrastructure/foundry/user-access-change.js?v=1.6.25";

let bg3HotbarSuppressionHookRegistered = false;
let bg3HotbarDeathSavesCompatRegistered = false;
let bg3HotbarStorageCommonActionsCompatRegistered = false;
let fixedRaceSizeHookRegistered = false;
let playerInventoryQuickButtonHookRegistered = false;
const PANEL_TOOL_NAME = `${MODULE_ID}-panel`;
const DND5E_ACTOR_SIZES = new Set(["tiny", "sm", "med", "lg", "huge", "grg"]);
const BG3_HOTBAR_MODULE_ID = "bg3-inspired-hotbar";
const BG3_DEATH_SAVES_CONTAINER_PATH = `/modules/${BG3_HOTBAR_MODULE_ID}/scripts/components/containers/DeathSavesContainer.js`;
const BG3_AUTO_POPULATE_CREATE_TOKEN_PATH = `/modules/${BG3_HOTBAR_MODULE_ID}/scripts/features/AutoPopulateCreateToken.js`;
function getBg3RuntimeModuleUrl(path) {
  const version = globalThis.game?.modules?.get?.(BG3_HOTBAR_MODULE_ID)?.version;
  return version ? `${path}?v=${encodeURIComponent(version)}` : path;
}
const BG3_DEATH_SAVES_PATCH_FLAG = Symbol.for(`${MODULE_ID}.bg3DeathSavesPatch`);
const BG3_STORAGE_COMMON_ACTIONS_PATCH_FLAG = Symbol.for(`${MODULE_ID}.bg3StorageCommonActionsPatch`);
const PLAYER_INVENTORY_BUTTON_SELECTOR = "[data-rebreya-player-inventory-button='true']";
const PLAYER_INVENTORY_BUTTON_GAP = 6;
const PLAYER_INVENTORY_BUTTON_LEFT = "calc(clamp(220px, 8.5vw, 280px) + 8px)";
const PLAYER_INVENTORY_BUTTON_SIZE = 36;
const playerInventoryPlacements = new WeakMap();
const PLAYER_INVENTORY_UTILITIES = Object.freeze([
  { key: "quest-log", label: "Квест лог", icon: "fa-book-open", method: "openQuestLogApp", direction: -1 },
  { key: "economy", label: "Экономика", icon: "fa-coins", method: "openEconomyApp", direction: 1 }
]);
const externalPanelToolRegistry = new PanelToolRegistry({
  moduleProvider: (moduleId) => globalThis.game?.modules?.get?.(moduleId) ?? null,
  refresh: () => rerenderSceneControls()
});

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasObjectKeys(value) {
  return isPlainObject(value) && Object.keys(value).length > 0;
}

export function shouldSuppressBg3HotbarAutoAdd(item) {
  if (!item || item.type !== "feat") {
    return false;
  }

  const rebreyaFlags = item.flags?.[MODULE_ID];
  const teyvankalFlags = item.flags?.teyvankal;
  const managed = item.getFlag?.(MODULE_ID, "managed") ?? rebreyaFlags?.managed;
  const automation = item.getFlag?.(MODULE_ID, "automation") ?? rebreyaFlags?.automation;
  const choiceOption = item.getFlag?.(MODULE_ID, "choiceOption") ?? rebreyaFlags?.choiceOption;
  const sourceType = item.getFlag?.(MODULE_ID, "sourceType") ?? rebreyaFlags?.sourceType;
  const classIdentifier = item.getFlag?.(MODULE_ID, "classIdentifier") ?? rebreyaFlags?.classIdentifier;
  const featureId = item.getFlag?.(MODULE_ID, "featureId") ?? rebreyaFlags?.featureId;

  return Boolean(
    managed
    || automation
    || choiceOption
    || sourceType
    || classIdentifier
    || featureId
    || hasObjectKeys(teyvankalFlags)
  );
}

export function applyBg3HotbarAutoAddSuppression(item, options) {
  if (!isPlainObject(options) || !shouldSuppressBg3HotbarAutoAdd(item)) {
    return false;
  }

  options.noBG3AutoAdd = true;
  return true;
}

function normalizeDeathSaveCounter(value) {
  const numericValue = Number(value ?? 0);
  return Number.isFinite(numericValue) ? Math.max(0, Math.floor(numericValue)) : 0;
}

function getBg3DeathSavesDisplaySetting() {
  try {
    return game.settings.get(BG3_HOTBAR_MODULE_ID, "showDeathSavingThrow") ?? "hide";
  }
  catch (_error) {
    return "hide";
  }
}

export function getBg3DeathSaveData(actor, display = getBg3DeathSavesDisplaySetting()) {
  const death = actor?.system?.attributes?.death ?? {};
  return {
    display,
    success: normalizeDeathSaveCounter(death.success),
    failure: normalizeDeathSaveCounter(death.failure)
  };
}

export function shouldSkipBg3HotbarCommonActionsForActor(actor) {
  return Boolean(actor && isNativeStorageObject(actor));
}

function isBg3HotbarActive() {
  try {
    return globalThis.game?.modules?.get?.(BG3_HOTBAR_MODULE_ID)?.active === true;
  }
  catch (_error) {
    return false;
  }
}

export async function patchBg3HotbarDeathSavesContainer({
  force = false,
  importModule = (path) => import(path)
} = {}) {
  if (!force && !isBg3HotbarActive()) {
    return false;
  }

  let module;
  try {
    module = await importModule(getBg3RuntimeModuleUrl(BG3_DEATH_SAVES_CONTAINER_PATH));
  }
  catch (error) {
    console.warn(`${MODULE_ID} | Failed to load BG3 hotbar death saves component for compatibility patch.`, error);
    return false;
  }

  const prototype = module?.DeathSavesContainer?.prototype;
  if (!prototype || prototype[BG3_DEATH_SAVES_PATCH_FLAG]) {
    return false;
  }

  prototype[BG3_DEATH_SAVES_PATCH_FLAG] = true;
  prototype.getData = async function getRebreyaSafeDeathSavesData() {
    return getBg3DeathSaveData(this.actor);
  };
  return true;
}

export async function patchBg3HotbarStorageCommonActions({
  force = false,
  importModule = (path) => import(path)
} = {}) {
  if (!force && !isBg3HotbarActive()) {
    return false;
  }

  let module;
  try {
    module = await importModule(getBg3RuntimeModuleUrl(BG3_AUTO_POPULATE_CREATE_TOKEN_PATH));
  }
  catch (error) {
    console.warn(`${MODULE_ID} | Failed to load BG3 hotbar token auto-populate for storage compatibility patch.`, error);
    return false;
  }

  const autoPopulateCreateToken = module?.AutoPopulateCreateToken;
  if (
    !autoPopulateCreateToken
    || typeof autoPopulateCreateToken._getCombatActionsList !== "function"
    || autoPopulateCreateToken[BG3_STORAGE_COMMON_ACTIONS_PATCH_FLAG]
  ) {
    return false;
  }

  const originalGetCombatActionsList = autoPopulateCreateToken._getCombatActionsList;
  autoPopulateCreateToken[BG3_STORAGE_COMMON_ACTIONS_PATCH_FLAG] = true;
  autoPopulateCreateToken._getCombatActionsList = async function getRebreyaStorageSafeCombatActions(actor, ...args) {
    if (shouldSkipBg3HotbarCommonActionsForActor(actor)) {
      return [];
    }

    return originalGetCombatActionsList.call(this, actor, ...args);
  };
  return true;
}

function registerBg3HotbarAutoAddSuppression() {
  if (bg3HotbarSuppressionHookRegistered || !globalThis.Hooks?.on) {
    return;
  }

  bg3HotbarSuppressionHookRegistered = true;
  Hooks.on("createItem", (item, options) => {
    applyBg3HotbarAutoAddSuppression(item, options);
  });
}

function registerBg3HotbarStorageCommonActionsCompat() {
  if (bg3HotbarStorageCommonActionsCompatRegistered || !globalThis.Hooks?.once) {
    return;
  }

  bg3HotbarStorageCommonActionsCompatRegistered = true;
  Hooks.once("ready", () => {
    patchBg3HotbarStorageCommonActions().catch((error) => {
      console.warn(`${MODULE_ID} | Failed to patch BG3 hotbar storage common actions.`, error);
    });
  });
}

function registerBg3HotbarDeathSavesCompat() {
  if (bg3HotbarDeathSavesCompatRegistered || !globalThis.Hooks?.once) {
    return;
  }

  bg3HotbarDeathSavesCompatRegistered = true;
  Hooks.once("ready", () => {
    patchBg3HotbarDeathSavesContainer().catch((error) => {
      console.warn(`${MODULE_ID} | Failed to patch BG3 hotbar death saves component.`, error);
    });
  });
}

function getItemFlag(item, key) {
  return item?.getFlag?.(MODULE_ID, key) ?? item?.flags?.[MODULE_ID]?.[key];
}

export async function applyFixedRaceSize(item) {
  if (!item || item.type !== "race") {
    return false;
  }

  const fixedSize = String(getItemFlag(item, "fixedSize") ?? "").trim();
  if (!DND5E_ACTOR_SIZES.has(fixedSize)) {
    return false;
  }

  const actor = item.parent ?? item.actor ?? null;
  if (!actor || actor.type !== "character") {
    return false;
  }

  if (actor.system?.traits?.size === fixedSize) {
    return false;
  }

  await actor.update({ "system.traits.size": fixedSize });
  return true;
}

function registerFixedRaceSizeHook() {
  if (fixedRaceSizeHookRegistered || !globalThis.Hooks?.on) {
    return;
  }

  fixedRaceSizeHookRegistered = true;
  Hooks.on("createItem", (item) => {
    applyFixedRaceSize(item).catch((error) => {
      console.error(`${MODULE_ID} | Failed to apply fixed race size.`, error);
    });
  });
}

function unwrapHtmlElement(value) {
  const HTMLElementClass = globalThis.HTMLElement;
  const element = Array.isArray(value) ? value[0] : value?.[0] ?? value;
  if (HTMLElementClass && element instanceof HTMLElementClass) {
    return element;
  }

  if (typeof element?.querySelector === "function") {
    return element;
  }

  return null;
}

function findPlayersRoot(element) {
  if (!element?.querySelector) {
    return null;
  }

  if (element.id === "players") {
    return element;
  }

  return element.closest?.("#players") ?? element.querySelector("#players");
}

export function resolvePlayerInventoryButtonAnchor(app, html = null) {
  const appRoot = findPlayersRoot(unwrapHtmlElement(app?.element ?? app));
  if (appRoot) {
    return appRoot;
  }

  const htmlRoot = findPlayersRoot(unwrapHtmlElement(html));
  if (htmlRoot) {
    return htmlRoot;
  }

  const jqueryResult = app?.element?.find?.("#players")?.[0] ?? html?.find?.("#players")?.[0] ?? null;
  if (jqueryResult) {
    return jqueryResult;
  }

  return globalThis.document?.getElementById?.("players") ?? null;
}

function formatViewportUnit(value, viewportSize, unit) {
  if (!Number.isFinite(value) || !Number.isFinite(viewportSize) || viewportSize <= 0) {
    return "0";
  }

  return `${Number(((value / viewportSize) * 100).toFixed(3))}${unit}`;
}

export function positionPlayerInventoryQuickButton(button, playersElement, { viewport = globalThis } = {}) {
  if (!button?.style || typeof playersElement?.getBoundingClientRect !== "function") {
    return false;
  }

  const rect = playersElement.getBoundingClientRect();
  const ownerDocument = playersElement.ownerDocument ?? globalThis.document;
  const viewportHeight = Number(
    viewport?.innerHeight
    ?? globalThis.innerHeight
    ?? ownerDocument?.documentElement?.clientHeight
    ?? 0
  );

  if (!Number.isFinite(rect?.right) || !Number.isFinite(rect?.top) || !Number.isFinite(rect?.height)) {
    return false;
  }

  const centerY = rect.top + (rect.height * 0.58);
  const minimumTop = PLAYER_INVENTORY_BUTTON_SIZE + PLAYER_INVENTORY_BUTTON_GAP + 8;
  const maximumTop = viewportHeight
    - PLAYER_INVENTORY_BUTTON_SIZE
    - PLAYER_INVENTORY_BUTTON_GAP
    - PLAYER_INVENTORY_BUTTON_SIZE
    - 8;
  const top = Math.max(
    minimumTop,
    Math.min(
      maximumTop,
      centerY - (PLAYER_INVENTORY_BUTTON_SIZE / 2)
    )
  );

  button.style.left = PLAYER_INVENTORY_BUTTON_LEFT;
  button.style.top = formatViewportUnit(top, viewportHeight, "vh");
  const buttonHost = ownerDocument?.body;
  for (const utility of PLAYER_INVENTORY_UTILITIES) {
    const utilityButton = buttonHost?.querySelector?.(`[data-rebreya-player-utility='${utility.key}']`);
    if (!utilityButton?.style) continue;
    const utilityTop = utility.direction < 0
      ? top - PLAYER_INVENTORY_BUTTON_GAP - PLAYER_INVENTORY_BUTTON_SIZE
      : top + PLAYER_INVENTORY_BUTTON_SIZE + PLAYER_INVENTORY_BUTTON_GAP;
    utilityButton.style.left = PLAYER_INVENTORY_BUTTON_LEFT;
    utilityButton.style.top = formatViewportUnit(utilityTop, viewportHeight, "vh");
  }
  return true;
}

function resolvePlayerInventoryQuickButtonImage(moduleApi) {
  try {
    const context = moduleApi?.groupContextService?.resolveReferenceForCurrentUser?.()
      ?? moduleApi?.getGroupContext?.()
      ?? moduleApi?.groupContextService?.resolveForCurrentUser?.()
      ?? null;
    const groupActor = context?.groupActor ?? null;
    const candidates = [
      groupActor?.prototypeToken?.texture?.src,
      groupActor?.img
    ];

    return candidates.find((value) => typeof value === "string" && value.trim())?.trim() ?? "";
  }
  catch {
    return "";
  }
}

function updatePlayerInventoryQuickButtonImage(button, moduleApi, ownerDocument) {
  const imageSrc = resolvePlayerInventoryQuickButtonImage(moduleApi);
  if (button.dataset.rebreyaPlayerInventoryImage === imageSrc) return;
  button.dataset.rebreyaPlayerInventoryImage = imageSrc;
  const media = ownerDocument.createElement(imageSrc ? "img" : "i");

  if (imageSrc) {
    media.src = imageSrc;
    media.alt = "";
    media.draggable = false;
  }
  else {
    media.classList?.add?.("fa-solid", "fa-bag-shopping");
  }

  media.setAttribute?.("aria-hidden", "true");
  button.replaceChildren?.(media);
}

function removeEmbeddedPlayerInventoryButton(playersElement, buttonHost) {
  const embeddedButton = playersElement?.querySelector?.(PLAYER_INVENTORY_BUTTON_SELECTOR);
  if (embeddedButton && embeddedButton.parentElement !== buttonHost) {
    embeddedButton.remove?.();
  }
}

function ensurePlayerInventoryUtilityButtons(buttonHost, ownerDocument, moduleApi) {
  for (const utility of PLAYER_INVENTORY_UTILITIES) {
    const selector = `[data-rebreya-player-utility='${utility.key}']`;
    if (buttonHost.querySelector(selector)) continue;
    const button = ownerDocument.createElement("button");
    button.type = "button";
    button.dataset.rebreyaPlayerUtility = utility.key;
    button.classList?.add?.("rm-player-inventory-utility-button");
    button.title = utility.label;
    button.setAttribute?.("aria-label", utility.label);
    const icon = ownerDocument.createElement("i");
    icon.classList?.add?.("fa-solid", utility.icon);
    icon.setAttribute?.("aria-hidden", "true");
    button.append?.(icon);
    button.addEventListener?.("click", async (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      try {
        await (moduleApi ?? globalThis.game?.rebreyaMain)?.[utility.method]?.();
      }
      catch (error) {
        console.error(`${MODULE_ID} | Failed to open ${utility.key} from player list launcher.`, error);
      }
    });
    buttonHost.append?.(button);
  }
}

function placePlayerInventoryQuickButton(button, playersElement, { viewport, deferPlacement }) {
  if (!deferPlacement || typeof viewport?.ResizeObserver !== "function") {
    positionPlayerInventoryQuickButton(button, playersElement, { viewport });
    return;
  }
  const previous = playerInventoryPlacements.get(button);
  if (previous?.anchor === playersElement) return;
  previous?.observer.disconnect();
  const observer = new viewport.ResizeObserver(() => {
    if (playersElement.isConnected !== false) positionPlayerInventoryQuickButton(button, playersElement, { viewport });
  });
  playerInventoryPlacements.set(button, { anchor: playersElement, observer });
  observer.observe(playersElement);
}

export function ensurePlayerInventoryQuickButton(
  playersElement,
  moduleApi = globalThis.game?.rebreyaMain,
  { viewport = globalThis, deferPlacement = false } = {}
) {
  const ownerDocument = playersElement?.ownerDocument ?? globalThis.document;
  const buttonHost = ownerDocument?.body;
  if (!playersElement || !buttonHost?.querySelector || !ownerDocument?.createElement) {
    return false;
  }

  removeEmbeddedPlayerInventoryButton(playersElement, buttonHost);

  const existingButton = buttonHost.querySelector(PLAYER_INVENTORY_BUTTON_SELECTOR);
  if (existingButton) {
    ensurePlayerInventoryUtilityButtons(buttonHost, ownerDocument, moduleApi);
    updatePlayerInventoryQuickButtonImage(existingButton, moduleApi, ownerDocument);
    placePlayerInventoryQuickButton(existingButton, playersElement, { viewport, deferPlacement });
    return false;
  }

  const label = "Открыть инвентарь Rebreya";
  const button = ownerDocument.createElement("button");
  button.type = "button";
  button.dataset.rebreyaPlayerInventoryButton = "true";
  button.classList?.add?.("rm-player-inventory-button");
  button.title = label;
  button.setAttribute?.("aria-label", label);
  updatePlayerInventoryQuickButtonImage(button, moduleApi, ownerDocument);
  button.addEventListener?.("click", async (event) => {
    event.preventDefault?.();
    event.stopPropagation?.();

    try {
      await (moduleApi ?? globalThis.game?.rebreyaMain)?.openInventoryApp?.();
    }
    catch (error) {
      console.error(`${MODULE_ID} | Failed to open inventory from player list button.`, error);
    }
  });

  if (typeof buttonHost.append === "function") {
    buttonHost.append(button);
  }
  else {
    buttonHost.appendChild?.(button);
  }
  ensurePlayerInventoryUtilityButtons(buttonHost, ownerDocument, moduleApi);
  placePlayerInventoryQuickButton(button, playersElement, { viewport, deferPlacement });
  return true;
}

function injectPlayerInventoryQuickButton(app, html) {
  const playersElement = resolvePlayerInventoryButtonAnchor(app, html);
  ensurePlayerInventoryQuickButton(playersElement, undefined, { deferPlacement: true });
}

export function refreshPlayerInventoryQuickButton(moduleApi = globalThis.game?.rebreyaMain) {
  const playersElement = resolvePlayerInventoryButtonAnchor(null, null);
  return ensurePlayerInventoryQuickButton(playersElement, moduleApi);
}

function registerPlayerInventoryQuickButtonHook() {
  if (playerInventoryQuickButtonHookRegistered || !globalThis.Hooks?.on) {
    return;
  }

  playerInventoryQuickButtonHookRegistered = true;
  Hooks.on("renderPlayerList", (app, html) => {
    injectPlayerInventoryQuickButton(app, html);
  });
  Hooks.on("renderPlayers", (app, html) => {
    injectPlayerInventoryQuickButton(app, html);
  });
  Hooks.once?.("ready", () => {
    injectPlayerInventoryQuickButton();
  });
  globalThis.addEventListener?.("resize", () => {
    refreshPlayerInventoryQuickButton();
  }, { passive: true });
}

function canShowRebreyaControls() {
  return true;
}

function isEconomyButtonVisible() {
  try {
    return game.settings.get(MODULE_ID, SETTINGS_KEYS.SHOW_BUTTON) !== false;
  }
  catch (_error) {
    return true;
  }
}

function rerenderSceneControls() {
  const controlsApp = ui?.controls;
  if (!controlsApp) {
    return;
  }

  try {
    controlsApp.render?.({ reset: true });
  }
  catch (_error) {
    controlsApp.render?.(true);
  }
}

export function registerExternalPanelTool(moduleId, definition) {
  return externalPanelToolRegistry.register(moduleId, definition);
}

export function unregisterExternalPanelTool(moduleId, toolName) {
  return externalPanelToolRegistry.unregister(moduleId, toolName);
}

export function publishPanelToolApi(moduleEntry, {
  register = registerExternalPanelTool,
  unregister = unregisterExternalPanelTool
} = {}) {
  if (!moduleEntry || typeof moduleEntry !== "object") {
    return null;
  }

  const currentApi = moduleEntry.api && typeof moduleEntry.api === "object"
    ? moduleEntry.api
    : {};
  const panelApi = {
    ...currentApi,
    registerPanelTool: (moduleId, definition) => register(moduleId, definition),
    unregisterPanelTool: (moduleId, toolName) => unregister(moduleId, toolName)
  };
  moduleEntry.api = panelApi;
  return panelApi;
}

function createSafeAction(callback, errorLabel) {
  return async (_event, active = true) => {
    if (active === false) {
      return;
    }

    try {
      await callback();
    }
    catch (error) {
      console.error(`${MODULE_ID} | ${errorLabel}`, error);
    }
  };
}

function isTilesLayer(layer) {
  if (!layer) {
    return false;
  }

  const tilesLayer = globalThis.canvas?.tiles ?? null;
  const layerName = String(
    layer.options?.name
    ?? layer.constructor?.layerOptions?.name
    ?? layer.name
    ?? ""
  );

  return layer === tilesLayer || layerName === "tiles";
}

function deactivateActiveTilesLayer() {
  const activeLayer = globalThis.canvas?.activeLayer ?? null;
  if (!isTilesLayer(activeLayer) || typeof activeLayer.deactivate !== "function") {
    return;
  }

  activeLayer.deactivate();
}

function createRebreyaControlChange() {
  return (_event, active = true) => {
    if (active === false) {
      return;
    }

    try {
      deactivateActiveTilesLayer();
    }
    catch (error) {
      console.warn(`${MODULE_ID} | Failed to deactivate tiles layer before opening Rebreya controls.`, error);
    }
  };
}

function buildToolsRecord() {
  const economyToolName = `${MODULE_ID}-economy`;
  const inventoryToolName = `${MODULE_ID}-inventory`;
  const alchemyToolName = `${MODULE_ID}-alchemy`;
  const groupsToolName = `${MODULE_ID}-groups`;
  const calendarToolName = `${MODULE_ID}-calendar`;
  const cosmologyToolName = `${MODULE_ID}-cosmology`;
  const lootgenToolName = `${MODULE_ID}-lootgen`;
  const sceneActivityToolName = `${MODULE_ID}-scene-activity`;
  const showEconomyButton = isEconomyButtonVisible();

  const tools = {
    [PANEL_TOOL_NAME]: {
      name: PANEL_TOOL_NAME,
      order: 0,
      title: game.i18n.localize("REBREYA_MAIN.Controls.GroupTitle"),
      icon: "fa-solid fa-box-open",
      visible: true
    },
    [economyToolName]: {
      name: economyToolName,
      order: 10,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenEconomy"),
      icon: "fa-solid fa-coins",
      button: true,
      visible: showEconomyButton,
      onChange: createSafeAction(
        () => game.rebreyaMain?.openEconomyApp?.(),
        "Economy control click failed."
      )
    },
    [inventoryToolName]: {
      name: inventoryToolName,
      order: 20,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenInventory"),
      icon: "fa-solid fa-box-open",
      button: true,
      visible: true,
      onChange: createSafeAction(
        () => game.rebreyaMain?.openInventoryApp?.(),
        "Inventory control click failed."
      )
    },
    [alchemyToolName]: {
      name: alchemyToolName,
      order: 22,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenAlchemy"),
      icon: "fa-solid fa-flask",
      button: true,
      visible: game.system?.id === "dnd5e",
      onChange: createSafeAction(() => game.rebreyaMain?.openAlchemyCraftingApp?.(), "Alchemy control click failed.")
    },
    [groupsToolName]: {
      name: groupsToolName,
      order: 25,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenGroups"),
      icon: "fa-solid fa-users",
      button: true,
      visible: game.user?.isGM === true,
      onChange: createSafeAction(
        () => game.rebreyaMain?.openGroupsApp?.(),
        "Groups control click failed."
      )
    },
    [calendarToolName]: {
      name: calendarToolName,
      order: 30,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenCalendar"),
      icon: "fa-solid fa-calendar-days",
      button: true,
      visible: true,
      onChange: createSafeAction(
        () => game.rebreyaMain?.openInventoryApp?.({ tab: "calendar" }),
        "Calendar control click failed."
      )
    },
    [cosmologyToolName]: {
      name: cosmologyToolName,
      order: 35,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenCosmology"),
      icon: "fa-solid fa-solar-system",
      button: true,
      visible: game.user?.isGM === true,
      onChange: createSafeAction(
        () => game.rebreyaMain?.openCosmologyApp?.(),
        "Cosmology control click failed."
      )
    },
    [sceneActivityToolName]: {
      name:sceneActivityToolName,order:45,title:"Открыть сцену",icon:"fa-solid fa-hourglass-half",button:true,
      visible:game.user?.isGM===true,
      onChange:createSafeAction(()=>game.rebreyaMain?.openSceneActivityApp?.(),"Scene activity control click failed.")
    },
    [lootgenToolName]: {
      name: lootgenToolName,
      order: 40,
      title: game.i18n.localize("REBREYA_MAIN.Controls.OpenLootgen"),
      icon: "fa-solid fa-sack-dollar",
      button: true,
      visible: game.user?.isGM === true,
      onChange: createSafeAction(
        () => game.rebreyaMain?.openLootgenApp?.({ newWindow: true }),
        "Lootgen control click failed."
      )
    }
  };

  for (const externalTool of externalPanelToolRegistry.list()) {
    let visible = false;
    try {
      visible = externalTool.visible() === true;
    }
    catch (error) {
      console.error(`${MODULE_ID} | ${externalTool.name} visibility check failed.`, error);
    }

    tools[externalTool.name] = {
      name: externalTool.name,
      order: externalTool.order,
      title: externalTool.title,
      icon: externalTool.icon,
      button: true,
      visible,
      onChange: createSafeAction(
        externalTool.onChange,
        `${externalTool.name} control click failed.`
      )
    };
  }

  return tools;
}

function buildToolsArray() {
  return Object.values(buildToolsRecord());
}

function buildControlRecord(controlsRecord) {
  const controlName = `${MODULE_ID}-rebreya`;
  const tokenControl = controlsRecord?.tokens ?? controlsRecord?.token ?? null;
  const tokenOrder = Number(tokenControl?.order ?? 0);
  const fallbackOrder = Object.keys(controlsRecord ?? {}).length + 100;
  const order = Number.isFinite(tokenOrder) ? tokenOrder + 1 : fallbackOrder;

  return {
    name: controlName,
    order,
    title: game.i18n.localize("REBREYA_MAIN.Controls.GroupTitle"),
    icon: "rebreya-main-control-icon",
    visible: true,
    onChange: createRebreyaControlChange(),
    tools: buildToolsRecord(),
    activeTool: PANEL_TOOL_NAME
  };
}

function buildControlArrayEntry(controlsArray) {
  const controlName = `${MODULE_ID}-rebreya`;
  const tokenIndex = controlsArray.findIndex((control) => control?.name === "tokens" || control?.name === "token");
  const tokenControl = tokenIndex >= 0 ? controlsArray[tokenIndex] : null;
  const tokenOrder = Number(tokenControl?.order ?? 0);
  const order = Number.isFinite(tokenOrder) ? tokenOrder + 1 : (controlsArray.length + 100);

  return {
    name: controlName,
    order,
    title: game.i18n.localize("REBREYA_MAIN.Controls.GroupTitle"),
    icon: "rebreya-main-control-icon",
    visible: true,
    onChange: createRebreyaControlChange(),
    tools: buildToolsArray(),
    activeTool: PANEL_TOOL_NAME
  };
}

function registerSceneControlInRecord(controls) {
  const controlName = `${MODULE_ID}-rebreya`;
  if (controls[controlName]) {
    return;
  }

  controls[controlName] = buildControlRecord(controls);
}

function registerSceneControlInArray(controls) {
  const controlName = `${MODULE_ID}-rebreya`;
  if (controls.some((control) => control?.name === controlName)) {
    return;
  }

  const rebreyaControl = buildControlArrayEntry(controls);
  const tokenIndex = controls.findIndex((control) => control?.name === "tokens" || control?.name === "token");
  if (tokenIndex >= 0) {
    controls.splice(tokenIndex + 1, 0, rebreyaControl);
  }
  else {
    controls.push(rebreyaControl);
  }
}

export function refreshEconomyLauncher() {
  rerenderSceneControls();
}

export function registerSceneControlsHook() {
  registerPlayerHeroicInspirationHooks();
  registerBg3HotbarAutoAddSuppression();
  registerBg3HotbarStorageCommonActionsCompat();
  registerBg3HotbarDeathSavesCompat();
  registerFixedRaceSizeHook();
  registerPlayerInventoryQuickButtonHook();

  Hooks.on("getSceneControlButtons", (controls) => {
    if (!canShowRebreyaControls() || !controls) {
      return;
    }

    if (Array.isArray(controls)) {
      registerSceneControlInArray(controls);
      return;
    }

    if (typeof controls === "object") {
      registerSceneControlInRecord(controls);
    }
  });

  Hooks.on("canvasReady", () => {
    rerenderSceneControls();
    refreshSceneActivities();
  });
  const refreshSceneActivities=()=>game.rebreyaMain?.refreshSceneActivityApps?.()?.catch(error=>console.warn(`${MODULE_ID} | Scene activity refresh failed.`,error));
  Hooks.on("updateUser", (_user, changes) => {
    if (changesUserAccess(changes)) refreshSceneActivities();
  });
  Hooks.on("deleteActor",refreshSceneActivities);
  Hooks.on("updateActor",(_actor,changes)=>{
    if(Object.keys(changes??{}).some(key=>key==="ownership"||key.startsWith("ownership.")||key==="system.members")||changes?.system?.members)refreshSceneActivities();
  });
}
