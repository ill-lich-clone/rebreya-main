import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { COMPENDIUM_SYNC_GROUPS } from "../scripts/data/compendium-sync-groups.js";

import { SpellAutomationRegistry } from "../scripts/combat/spell-automation-registry.js";
import { SpellInstanceRuntime } from "../scripts/combat/spell-instance-runtime.js";
import { SummonLifecycleRuntime } from "../scripts/combat/summon-lifecycle-runtime.js";
import { PrivilegedMutationGateway } from "../scripts/application/privileged-mutation-gateway.js?v=1.5.3";
import { TransportCompendiumService } from "../scripts/data/transport-compendium.js?v=1.6.22";
import { BuiltinStorageActorService } from "../scripts/data/builtin-storage-actor-service.js?v=1.5.68";
import { StorageOpenSoundService } from "../scripts/data/storage-open-sound-service.js?v=1.4.145-coin-icons-storage-sound";
import { GrappleAutomationService } from "../scripts/combat/grapple-automation-service.js?v=1.5.81";
import { GrappleMacroService } from "../scripts/combat/grapple-macro-service.js?v=1.6.51";
import { SandChildService } from "../scripts/combat/sand-child-service.js?v=1.6.16";
import { GrapplePlacementPreview } from "../scripts/combat/grapple-placement-preview.js?v=1.5.59";
import {
  COMMAND_REQUEST_TYPE,
  COMMAND_RESULT_TYPE
} from "../scripts/infrastructure/foundry/socket-command-bus.js?v=1.5.3";
import { SPELL_INSTANCE_MUTATION_COMMAND } from "../scripts/integrations/spell-instance-socket.js";
import { SUMMON_LIFECYCLE_MUTATION_COMMAND } from "../scripts/integrations/summon-lifecycle-socket.js";

test("the expedition recipe book opens through its connector without an inventory tab button", async () => {
  const [main,inventory,template] = await Promise.all([
    readFile(new URL("../scripts/main.js",import.meta.url),"utf8"),
    readFile(new URL("../scripts/ui/inventory-app.js",import.meta.url),"utf8"),
    readFile(new URL("../templates/inventory-app.hbs",import.meta.url),"utf8")
  ]);
  assert.match(main,/async openExpeditionRecipeBook\(/u);
  assert.doesNotMatch(inventory,/expedition-recipe-book|openExpeditionRecipeBook/u);
  assert.doesNotMatch(template,/expedition-recipe-book/u);
});

test("current release reuses the catalog icon cache graph", async () => {
  const iconServiceNames = [
    "materials-compendium",
    "gear-compendium",
    "magic-items-compendium",
    "feats-compendium",
    "backgrounds-compendium",
    "states-compendium",
    "races-compendium",
    "classes-compendium",
    "transport-compendium",
    "actions-compendium",
    "downtime-compendium"
  ];
  const sharedCacheImporters = [
    ...iconServiceNames,
    "gear-icon-resolver",
    "glossary-compendium",
    "spells-compendium",
    "transport-actor-builder"
  ];
  const [manifestSource, mainSource, serviceSource, syncSource, appSource, queueSource, ...cacheImporterSources] = await Promise.all([
    readFile(new URL("../module.json", import.meta.url), "utf8"),
    readFile(new URL("../scripts/main.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/data/inventory-service.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/integrations/inventory-sync.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/ui/inventory-app.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/combat/reaction-queue-service.js", import.meta.url), "utf8"),
    ...sharedCacheImporters.map((name) => readFile(new URL(`../scripts/data/${name}.js`, import.meta.url), "utf8"))
  ]);
  const manifest = JSON.parse(manifestSource);
  assert.equal(manifest.version, "1.6.52");
  assert.deepEqual(manifest.esmodules, [`scripts/main-${manifest.version}.js`]);
  assert.match(mainSource, /application\/equipment-size-service\.js\?v=1\.6\.4/u);
  assert.match(mainSource, /combat\/reaction-queue-service\.js\?v=1\.6\.0/u);
  assert.match(queueSource, /managed-reaction-session\.js\?v=1\.6\.0/u);
  assert.match(mainSource, /integrations\/midi-reaction-adapter\.js\?v=1\.6\.2/u);
  for (const service of ["reaction-capability-index", "rune-knight-automation-service", "spell-automation-service", "size-automation-service"]) {
    assert.ok(mainSource.includes(`./combat/${service}.js?v=1.6.52"`), service);
  }
  assert.match(mainSource, /automation\/item-upgrade-automation-service\.js\?v=1\.6\.52/u);
  assert.match(mainSource, /data\/repository\.js\?v=1\.6\.47/u);
  assert.doesNotMatch(manifestSource, /main-1\.4\.319\.js/u);
  assert.match(mainSource, /data\/inventory-service\.js\?v=1\.6\.44/u);
  assert.match(mainSource, /data\/storage-command-service\.js\?v=1\.6\.22/u);
  assert.match(mainSource, /integrations\/inventory-sync\.js\?v=1\.6\.44/u);
  assert.match(syncSource, /data\/inventory-service\.js\?v=1\.6\.44/u);
  assert.match(appSource, /integrations\/inventory-sync\.js\?v=1\.6\.44/u);
  assert.match(serviceSource, /gear-icon-resolver\.js\?v=1\.4\.327/u);
  assert.equal(mainSource.match(/ui\/inventory-app\.js\?v=1\.6\.44/gu)?.length ?? 0, 3);
  for (const source of [serviceSource, appSource]) {
    assert.match(source, /inventory-folder-tree\.js\?v=1\.6\.1/u);
    assert.match(source, /inventory-weight\.js\?v=1\.5\.94/u);
    assert.match(source, /inventory-acquisition-history\.js\?v=1\.4\.318/u);
  }
  for (const name of iconServiceNames) {
    const cacheVersion = name === "feats-compendium" ? "1\\.6\\.51"
      : ["actions-compendium", "transport-compendium",
      "materials-compendium"].includes(name) ? "1\\.6\\.22"
      : name === "spells-compendium" ? "1\\.5\\.102"
      : name === "magic-items-compendium" ? "1\\.6\\.50"
      : name === "gear-compendium" ? "1\\.6\\.29"
        : name === "classes-compendium" ? "1\\.6\\.23"
        : "1\\.4\\.330";
    assert.match(mainSource, new RegExp(`data/${name}\\.js\\?v=${cacheVersion}`, "u"));
  }
  assert.match(mainSource, /data\/compendium-utils\.js\?v=1\.4\.327/u);
  assert.match(mainSource, /data\/trader-service\.js\?v=1\.5\.49/u);
  assert.equal(mainSource.match(/clearNamedIconCache\(\);/gu)?.length ?? 0, 1);
  assert.ok(mainSource.indexOf("clearNamedIconCache();") < mainSource.indexOf("return publish[id]();"));
  for (const source of cacheImporterSources) {
    assert.match(source, /compendium-utils\.js\?v=1\.4\.327/u);
  }
  for (const source of cacheImporterSources.slice(0, iconServiceNames.length)) {
    assert.doesNotMatch(source, /forceRefresh\s*:\s*true/u);
  }
});

test("composition root exposes one personal inventory pin method without a socket command", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.equal(source.match(/\n  setInventoryFolderPinned\(/gu)?.length ?? 0, 1);
  assert.match(source, /return this\.inventoryService\.setInventoryFolderPinned\(groupActorId, folderId, pinned\);/u);
  assert.doesNotMatch(source, /inventory\.folder\.pin|INVENTORY_FOLDER_PIN_COMMAND/u);
});

test("composition root exposes one typed inventory folder batch API", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.equal(source.match(/\n  async runInventoryFolderBatch\(/gu)?.length ?? 0, 1);
  assert.equal(source.match(/register\(INVENTORY_FOLDER_BATCH_COMMAND/gu)?.length ?? 0, 1);
  assert.match(source, /keyedMutationScheduling\(\(payload\) => \[groupKey\(payload\.groupActorId\)\]\)/u);
  assert.match(source, /socketCommandBus\.request\(INVENTORY_FOLDER_BATCH_COMMAND, exactPayload\)/u);
});

test("managed compendia preserve the publication order of all pack references", () => {
  const published = new Set();
  for (const { id, dependsOn = [] } of COMPENDIUM_SYNC_GROUPS) {
    for (const dependency of dependsOn) assert.ok(published.has(dependency), `${id} requires ${dependency}`);
    published.add(id);
  }
  assert.deepEqual(COMPENDIUM_SYNC_GROUPS.find(({ id }) => id === "feats").dependsOn, ["actions", "glossary"]);
});

test("composition root separates alchemy publication and owned potion changes", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.equal(source.match(/import \{ AlchemyCompendiumService \} from "\.\/data\/alchemy-compendium\.js\?v=1\.5\.72";/gu)?.length ?? 0, 1);
  assert.equal(source.match(/this\.alchemyCompendium = new AlchemyCompendiumService\(\);/gu)?.length ?? 0, 1);
  assert.equal(source.match(/alchemy: \(\) => this\.alchemyCompendium\.sync\(model\.alchemyProducts\)/gu)?.length ?? 0, 1);
  assert.equal(source.match(/await this\.alchemyCompendium\.syncOwnedPotionActivities\(model\.alchemyProducts\);/gu)?.length ?? 0, 1);
  assert.match(source, /const active = \(\) => isActiveGmClient\(globalThis\.game\) && game\.system\?\.id === "dnd5e"/u);
  assert.match(source, /id !== "alchemy" \|\| alchemyAvailable/u);
  assert.match(source, /if \(alchemyAvailable\) await this\.alchemyCompendium\.syncOwnedPotionActivities/u);
  assert.match(source, /reloadData\([\s\S]*?await this\.#syncManagedCompendia\(model, \{ force: true \}\)/u);
});

test("composition root wires one alchemy bomb runtime and its typed command", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.equal(source.match(/this\.alchemyBombRuntimeService = new AlchemyBombRuntimeService\(/gu)?.length ?? 0, 1);
  assert.equal(source.match(/registerAlchemyBombSocketCommand\(this\);/gu)?.length ?? 0, 1);
  assert.match(source, /ALCHEMY_BOMB_MUTATION_COMMAND,[\s\S]*payload,[\s\S]*alchemy-bomb:/u);
  assert.match(source, /statusService: this\.combatStatusService/u);
  assert.match(source, /durabilityService: this\.durabilityService/u);
  assert.match(source, /mapObjectTokenService: this\.mapObjectTokenService/u);
});

test("composition root wires the potion receipt repository and registers its setting", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.match(source, /reservationRepository:\s*this\.worldSettingMutationRepository/u);
  assert.equal(source.match(/registerAlchemyReagentSettings\(\);/gu)?.length ?? 0, 1);
  assert.equal(source.match(/registerAlchemyReagentSocketCommand\(this\.privilegedMutationGateway, this\.alchemyReagentService\);/gu)?.length ?? 0, 1);
});

function createHooks() {
  const onceCallbacks = new Map();
  const listeners = new Map();
  return {
    onceCallbacks,
    listeners,
    once(name, callback) {
      onceCallbacks.set(name, callback);
    },
    on(name, callback) {
      const callbacks = listeners.get(name) ?? [];
      callbacks.push(callback);
      listeners.set(name, callbacks);
      return callbacks.length;
    }
  };
}

function replaceGlobal(name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  return () => {
    if (descriptor) {
      Object.defineProperty(globalThis, name, descriptor);
      return;
    }
    delete globalThis[name];
  };
}

test("ready composes spell automation on one registry alongside legacy hook registrations", async () => {
  const Hooks = createHooks();
  const module = { version: "1.4.194" };
  const emittedSocketMessages = [];
  const createdChatMessages = [];
  const activeGm = { active: true, id: "gm", isGM: true };
  let actorLookups = 0;
  let timerCalls = 0;
  const restores = [
    replaceGlobal("Hooks", Hooks),
    replaceGlobal("Actor", class Actor {}),
    replaceGlobal("Item", class Item {}),
    replaceGlobal("Macro", class Macro {}),
    replaceGlobal("ChatMessage", {
      async create(data) {
        createdChatMessages.push(structuredClone(data));
        return { id: "module-version-notice" };
      }
    }),
    replaceGlobal("CONFIG", {}),
    replaceGlobal("fetch", async (url) => {
      assert.equal(url, "modules/rebreya-main/data/lootgen-narrative-variants.json");
      return {
        ok: true,
        async json() {
          return {
            schemaVersion: 1,
            variants: [{
              variantId: "book-composition",
              gearId: "book",
              sourceName: "Книга",
              title: "Композиция",
              description: "Проверка ready-hook.",
              rank: 1
            }]
          };
        }
      };
    }),
    replaceGlobal("fromUuid", async () => {
      actorLookups += 1;
      return null;
    }),
    replaceGlobal("setTimeout", (...args) => {
      timerCalls += 1;
      return globalThis.setImmediate(...args);
    }),
    replaceGlobal("foundry", {
      utils: {
        getProperty(source, path) {
          return path.split(".").reduce((value, key) => value?.[key], source);
        },
        setProperty(source, path, value) {
          const keys = path.split(".");
          const lastKey = keys.pop();
          const target = keys.reduce((current, key) => (current[key] ??= {}), source);
          target[lastKey] = value;
          return true;
        },
        deepClone(value) {
          return structuredClone(value);
        }
      }
    }),
    replaceGlobal("ui", { notifications: { error() {}, info() {}, warn() {} } }),
    replaceGlobal("game", {
      modules: new Map([["rebreya-main", module]]),
      socket: {
        emit(channel, message) {
          emittedSocketMessages.push({ channel, message });
        },
        on() {}
      },
      system: { id: "dnd5e" },
      user: activeGm,
      users: { activeGM: activeGm, contents: [activeGm] },
      messages: { contents: [] },
      settings: { get: () => false }
    })
  ];

  try {
    const { RebreyaMainModule } = await import(new URL("../scripts/main.js?composition-test", import.meta.url));
    RebreyaMainModule.prototype.initialize = async () => {};

    await Hooks.onceCallbacks.get("ready")();

    const createdBook = {
      pack: null,
      toObject: () => ({
        name: "Книга",
        system: { description: { value: "base" }, quantity: 4 },
        flags: { "rebreya-main": { gearId: "book" } }
      }),
      updateSource(patch) {
        this.patch = patch;
      }
    };
    for (const callback of Hooks.listeners.get("preCreateItem") ?? []) {
      callback(createdBook, {}, {}, "gm");
    }
    assert.equal(createdBook.patch.flags["rebreya-main"].narrativeVariantId, "book-composition");
    assert.equal(createdBook.patch.system.quantity, 1);

    assert.deepEqual(createdChatMessages, [{
      user: "gm",
      whisper: ["gm"],
      content: "<p>Rebreya Main v1.4.194 загружен.</p>"
    }]);

    const moduleApi = module.api;
    assert.equal(typeof moduleApi.treatWounds, "function");
    assert.equal(moduleApi.treatWoundsService.journal, moduleApi.inventoryService.mutationJournal);
    assert.equal(moduleApi.treatWoundsService.adapter, moduleApi.treatWoundsAdapter);
    const treatmentRequests = [];
    const originalTreatmentMutate = moduleApi.privilegedMutationGateway.mutate;
    moduleApi.privilegedMutationGateway.mutate = async (command,payload) => { treatmentRequests.push({command,payload}); return {phase:"completed",intent:{operationId:payload.operationId}}; };
    moduleApi.pendingTreatWoundsIntent={operationId:"treatment-replay"};
    await moduleApi.treatWounds();
    assert.deepEqual(treatmentRequests,[{command:"treat-wounds.resume",payload:{operationId:"treatment-replay"}}]);
    assert.equal(moduleApi.pendingTreatWoundsIntent,null);
    moduleApi.pendingTreatWoundsIntent={operationId:"missing-treatment"};
    moduleApi.privilegedMutationGateway.mutate=async()=>{throw Object.assign(new Error("missing"),{code:"operation-not-found"});};
    await assert.rejects(moduleApi.requestTreatWoundsAction("resume",{operationId:"missing-treatment"}));
    assert.equal(moduleApi.pendingTreatWoundsIntent,null);
    moduleApi.privilegedMutationGateway.mutate=originalTreatmentMutate;
    assert.equal(moduleApi.storageCommandService.lootgenTemplateItems, moduleApi.lootgenTemplateItems);
    assert.equal(typeof moduleApi.resolveLootgenTemplate, "function");
    assert.equal(typeof moduleApi.assignStorageLootgenTemplate, "function");
    assert.equal(typeof moduleApi.clearStorageLootgenTemplate, "function");
    const equippedSyncResult = { dryRun: true, updated: [] };
    const ownedSyncOptions = [];
    moduleApi.magicItemsCompendium = {
      async syncOwnedMagicItems(options) {
        ownedSyncOptions.push(options);
        return equippedSyncResult;
      }
    };
    assert.equal(
      await moduleApi.syncOwnedMagicItems({ dryRun: true }),
      equippedSyncResult
    );
    assert.equal(
      await moduleApi.syncEquippedMagicItems({ dryRun: true }),
      equippedSyncResult
    );
    assert.deepEqual(ownedSyncOptions, [{ dryRun: true }, { dryRun: true }]);
    assert.ok(moduleApi.privilegedMutationGateway instanceof PrivilegedMutationGateway);
    assert.ok(moduleApi.builtinStorageActorService instanceof BuiltinStorageActorService);
    assert.equal("builtinCoinTemplateService" in moduleApi, false);
    assert.equal(typeof moduleApi.restoreBuiltinCoinTemplates, "undefined");
    assert.ok(moduleApi.storageOpenSoundService instanceof StorageOpenSoundService);
    assert.ok(moduleApi.grappleAutomationService instanceof GrappleAutomationService);
    assert.ok(moduleApi.grappleMacroService instanceof GrappleMacroService);
    assert.ok(moduleApi.sandChildService instanceof SandChildService);
    assert.equal(typeof moduleApi.absorbSandFromSelection, "function");
    assert.ok(moduleApi.grapplePlacementPreview instanceof GrapplePlacementPreview);
    assert.equal(typeof moduleApi.toggleGrapple, "function");
    assert.equal(typeof moduleApi.toggleMounted, "function");
    const previousCanvas = globalThis.canvas, previousTargets = game.user.targets, previousToggle = moduleApi.combatAttackService.toggleMounted;
    const rider = { uuid: "Scene.scene.Token.rider", flags: { "rebreya-main": {} } }, mount = { uuid: "Scene.scene.Token.mount" };
    const mountedRequests = [];
    globalThis.canvas = { tokens: { controlled: [{ document: rider }] } };
    game.user.targets = new Set([{ document: mount }]);
    moduleApi.combatAttackService.toggleMounted = async (payload, context) => { mountedRequests.push({ payload, context }); return { mounted: payload.action === "mount" }; };
    try {
      await moduleApi.toggleMounted();
      rider.flags["rebreya-main"].mountedOn = mount.uuid; game.user.targets = new Set();
      await moduleApi.toggleMounted();
      assert.deepEqual(mountedRequests.map(entry => [entry.payload.action, entry.payload.riderTokenUuid, entry.payload.mountTokenUuid]), [
        ["mount", rider.uuid, mount.uuid], ["dismount", rider.uuid, mount.uuid]
      ]);
      assert.ok(mountedRequests.every(entry => entry.context.sender === activeGm));
    } finally { globalThis.canvas = previousCanvas; game.user.targets = previousTargets; moduleApi.combatAttackService.toggleMounted = previousToggle; }
    assert.equal(typeof moduleApi.moveGrappled, "function");
    assert.equal(typeof moduleApi.applyTwisted, "function");
    const mutateBeforeDisarmCheck = moduleApi.privilegedMutationGateway.mutate;
    moduleApi.pendingDisarmIntent = { operationId: "rejected-start" };
    moduleApi.privilegedMutationGateway.mutate = async () => { throw Object.assign(new Error("outside range"), { code: "out-of-range" }); };
    await assert.rejects(moduleApi.requestDisarmAction("start", moduleApi.pendingDisarmIntent));
    assert.equal(moduleApi.pendingDisarmIntent, null);
    moduleApi.pendingDisarmIntent = { operationId: "uncertain-start" };
    moduleApi.privilegedMutationGateway.mutate = async () => { throw Object.assign(new Error("timeout"), { code: "request-timeout" }); };
    await assert.rejects(moduleApi.requestDisarmAction("start", moduleApi.pendingDisarmIntent));
    assert.equal(moduleApi.pendingDisarmIntent.operationId, "uncertain-start");
    moduleApi.privilegedMutationGateway.mutate = async () => { throw Object.assign(new Error("missing"), { code: "operation-not-found" }); };
    await assert.rejects(moduleApi.openDisarmOperation("uncertain-start"));
    assert.equal(moduleApi.pendingDisarmIntent, null);
    moduleApi.privilegedMutationGateway.mutate = mutateBeforeDisarmCheck;
    for (const hook of ["preUpdateToken", "deleteActiveEffect", "deleteToken", "canvasReady"]) {
      assert.ok((Hooks.listeners.get(hook)?.length ?? 0) >= 1, hook);
    }
    const restoredDocuments = {
      folder: { id: "storage-folder" },
      actors: [{ id: "copper" }]
    };
    moduleApi.builtinStorageActorService = {
      async sync() {
        return restoredDocuments;
      }
    };
    assert.equal(await moduleApi.restoreBuiltinStorageActors(), restoredDocuments);

    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args);
    try {
      moduleApi.builtinStorageActorService = {
        async sync() {
          throw new Error("folder unavailable");
        }
      };
      assert.equal(await moduleApi.restoreBuiltinStorageActors(), null);
    }
    finally {
      console.warn = originalWarn;
    }
    assert.match(String(warnings[0]?.[0] ?? ""), /Failed to restore built-in storage actors/u);
    assert.ok(moduleApi.spellAutomationRegistry instanceof SpellAutomationRegistry);
    assert.ok(moduleApi.spellInstanceRuntime instanceof SpellInstanceRuntime);
    assert.ok(moduleApi.summonLifecycleRuntime instanceof SummonLifecycleRuntime);
    assert.equal(moduleApi.spellInstanceRuntime.activeOperationCount, 0);
    assert.equal(moduleApi.summonLifecycleRuntime.pendingClaimCount, 0);
    assert.equal(moduleApi.spellAutomationHookBridge.registry, moduleApi.spellAutomationRegistry);
    assert.ok(moduleApi.spellInterceptionRuntime);
    assert.ok(moduleApi.spellAreaRuntime);
    assert.equal(typeof moduleApi.spellAutomationService?.initialize, "function");
    assert.ok(moduleApi.transportCompendium instanceof TransportCompendiumService);
    assert.equal(
      moduleApi.spellAutomationRegistry.resolve({ runtime: "instance", recipe: "melfs-minute-meteors", version: 1 }),
      moduleApi.melfsMinuteMeteorsRecipe
    );
    const diagnostics = moduleApi.getSpellAutomationDiagnostics();
    assert.ok(Object.isFrozen(diagnostics));
    assert.ok(Object.isFrozen(diagnostics.recipes));
    assert.deepEqual(diagnostics.recipes, ["instance:melfs-minute-meteors:v1"]);
    assert.equal(diagnostics.activeOperations, 0);
    assert.equal(diagnostics.pendingSummonClaims, 0);
    assert.throws(() => diagnostics.recipes.push("instance:leak:v1"), TypeError);

    const summonProvider = moduleApi.registerSummonProvider({
      runtime: "summon",
      recipe: "composition-summon",
      version: 1
    });
    assert.equal(
      moduleApi.spellAutomationRegistry.resolve({ runtime: "summon", recipe: "composition-summon", version: 1 }),
      summonProvider
    );

    assert.equal(moduleApi.socketCommandBus.handleMessage({
      type: COMMAND_REQUEST_TYPE,
      command: SPELL_INSTANCE_MUTATION_COMMAND,
      requestId: "invalid-spell-instance-mutation",
      senderId: activeGm.id,
      payload: {}
    }, { transportSenderId: activeGm.id }), true);
    await new Promise((resolve) => setImmediate(resolve));
    const response = emittedSocketMessages.find(({ message }) => (
      message?.type === COMMAND_RESULT_TYPE
      && message.command === SPELL_INSTANCE_MUTATION_COMMAND
      && message.requestId === "invalid-spell-instance-mutation"
    ));
    assert.deepEqual(response?.message, {
      type: COMMAND_RESULT_TYPE,
      command: SPELL_INSTANCE_MUTATION_COMMAND,
      requestId: "invalid-spell-instance-mutation",
      forUserId: activeGm.id,
      senderId: activeGm.id,
      ok: false,
      error: {
        code: "invalid-payload",
        message: "Socket command payload is invalid"
      }
    });
    assert.equal(actorLookups, 0);
    assert.equal(timerCalls, 0);
    assert.ok(emittedSocketMessages.every(({ message }) => message?.type === COMMAND_RESULT_TYPE));

    assert.equal(moduleApi.socketCommandBus.handleMessage({
      type: COMMAND_REQUEST_TYPE,
      command: SUMMON_LIFECYCLE_MUTATION_COMMAND,
      requestId: "invalid-summon-lifecycle-mutation",
      senderId: activeGm.id,
      payload: {}
    }, { transportSenderId: activeGm.id }), true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(emittedSocketMessages.find(({ message }) => (
      message?.type === COMMAND_RESULT_TYPE
      && message.command === SUMMON_LIFECYCLE_MUTATION_COMMAND
      && message.requestId === "invalid-summon-lifecycle-mutation"
    ))?.message.error?.code, "invalid-payload");

    const handlers = { preUseActivity: () => false, postSummon: () => true };
    moduleApi.spellInterceptionRuntime.registerRecipe({ recipe: "counterspell", version: 1, handlers });
    moduleApi.spellAreaRuntime.registerRecipe({ recipe: "moonbeam", version: 1, handlers: {} });
    assert.equal(
      moduleApi.spellAutomationRegistry.resolve({ runtime: "interception", recipe: "counterspell", version: 1 })?.handlers?.preUseActivity,
      handlers.preUseActivity
    );
    assert.equal(
      moduleApi.spellAutomationRegistry.resolve({ runtime: "area", recipe: "moonbeam", version: 1 })?.handlers?.preUseActivity,
      undefined
    );

    const activity = {
      flags: { "rebreya-main": { spellAutomation: { runtime: "interception", recipe: "counterspell", version: 1 } } }
    };
    const preUseResults = Hooks.listeners.get("dnd5e.preUseActivity").map((callback) => callback(activity, {}, {}, {}));
    assert.ok(preUseResults.includes(false));
    assert.ok(Hooks.listeners.has("combatTurn"));
    assert.ok(Hooks.listeners.has("dnd5e.postSummon"));
    assert.equal(
      await Promise.all(Hooks.listeners.get("dnd5e.postSummon").map((callback) => callback(activity, {}, [], {})))
        .then((results) => results.filter((result) => result === true).length),
      Hooks.listeners.get("dnd5e.postSummon").length
    );
  }
  finally {
    restores.reverse().forEach((restore) => restore());
  }
});

test("composition root synchronizes the managed transport Actor compendium", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");

  assert.match(source, /import\s+\{\s*TransportCompendiumService\s*\}\s+from\s+"\.\/data\/transport-compendium\.js\?v=1\.6\.22";/u);
  assert.match(source, /this\.transportCompendium\s*=\s*new TransportCompendiumService/u);
  assert.match(source, /transport: \(\) => this\.transportCompendium\.sync\(null, \{ syncWorldActors: false \}\)/u);
  assert.match(source, /\(\) => this\.transportCompendium\.syncWorldActors\(\)/u);
  assert.match(source, /registerTransportGroupDropHooks\(moduleApi,\s*\{\s*Hooks\s*\}\);/u);
  assert.match(source, /registerTransportVehicleSheetHooks\(moduleApi,\s*\{\s*Hooks\s*\}\);/u);
});

test("composition root owns grapple services, typed commands, public macros, and managed sync", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  assert.equal(source.match(/new GrappleAutomationService\(/gu)?.length, 1);
  assert.equal(source.match(/new GrappleMacroService\(/gu)?.length, 1);
  assert.equal(source.match(/new GrapplePlacementPreview\(/gu)?.length, 1);
  for (const command of [
    "GRAPPLE_TOGGLE_COMMAND",
    "GRAPPLE_PLACE_COMMAND",
    "GRAPPLE_DRAG_COMMAND",
    "GRAPPLE_RELEASE_AND_MOVE_COMMAND"
  ]) {
    assert.equal(source.match(new RegExp(`socketCommandBus\\.register\\(${command},`, "gu"))?.length, 1, command);
  }
  assert.match(source, /async toggleGrapple\(\)/u);
  assert.match(source, /async moveGrappled\(\)/u);
  assert.match(source, /await this\.grappleMacroService\.syncManagedDocuments\(\)/u);
  assert.match(source, /await this\.grappleAutomationService\.reconcileScene\(globalThis\.canvas\.scene\)/u);
});

test("composition root exposes safe public city reads and GM-only presentation mutations", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");

  assert.match(
    source,
    /import\s+\{\s*buildPublicCitySnapshot,\s*buildPublicEconomySnapshot\s*\}\s+from\s+"\.\/application\/public-economy-read-model\.js\?v=1\.5\.49";/u
  );
  for (const methodName of [
    "getPublicCitySnapshot",
    "getPublicEconomySnapshot",
    "getCityPresentation",
    "updateCityPresentation",
    "resetCityPresentation",
    "refreshCityViews"
  ]) {
    assert.match(source, new RegExp(`(?:async\\s+)?${methodName}\\(`, "u"), methodName);
  }
  assert.equal(source.match(/this\.cityApps\s*=\s*new Map\(\)/gu)?.length, 1);
  assert.doesNotMatch(source, /publicCityApps|playerCityApps|new PublicCityApp/u);
  assert.match(source, /return this\.openTraderV2\(cityId, traderKey, options\)/u);

  const publicCityStart = source.indexOf("  async getPublicCitySnapshot(cityId)");
  const publicCityEnd = source.indexOf("\n  async getPublicEconomySnapshot()", publicCityStart);
  assert.notEqual(publicCityStart, -1);
  assert.notEqual(publicCityEnd, -1);
  const publicCityMethod = source.slice(publicCityStart, publicCityEnd);
  assert.match(publicCityMethod, /return buildPublicCitySnapshot\(/u);
  assert.doesNotMatch(publicCityMethod, /return this\.getCitySnapshot\(cityId\)/u);

  const updateStart = source.indexOf("  async updateCityPresentation(cityId, patch = {})");
  const updateEnd = source.indexOf("\n  async resetCityPresentation", updateStart);
  assert.notEqual(updateStart, -1);
  assert.notEqual(updateEnd, -1);
  const updateMethodSource = source.slice(updateStart, updateEnd);
  assert.match(updateMethodSource, /privilegedMutationGateway\.mutate\(ECONOMY_CITY_PRESENTATION_UPDATE_COMMAND/u);
  assert.doesNotMatch(updateMethodSource, /game\.user\?\.isGM/u);
  assert.match(updateMethodSource, /refreshCityViews\(\{ cityIds: \[cityId\] \}\)/u);
});

test("composition root owns one inventory ingress graph and one batch dispatch helper", async () => {
  const source = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");

  assert.match(
    source,
    /\.\/data\/inventory-service\.js\?v=1\.6\.44/u,
    "inventory-service cache key must change with the catalog icon workflow"
  );
  assert.equal(source.match(/new InventoryIngressRuleCompilerCache\(/gu)?.length, 1);
  assert.equal(source.match(/new InventoryIngressPlanner\(/gu)?.length, 1);
  for (const command of [
    "INVENTORY_INGRESS_LOOTGEN_COMMAND"
  ]) {
    assert.equal(source.match(new RegExp(`register\\(${command},`, "gu"))?.length, 1, command);
  }
  for (const command of [
    "INVENTORY_INGRESS_RULE_CREATE_COMMAND",
    "INVENTORY_INGRESS_RULE_UPDATE_COMMAND",
    "INVENTORY_INGRESS_RULE_DELETE_COMMAND"
  ]) {
    assert.equal(source.match(new RegExp(`registerInventoryOrganizationMutation\\(\\s*${command},`, "gu"))?.length, 1, command);
  }
  for (const method of [
    "getInventoryIngressRuleState",
    "createInventoryIngressRule",
    "updateInventoryIngressRule",
    "deleteInventoryIngressRule",
    "claimLootgenChatAllToInventory",
    "claimStorageAll",
    "importInventoryDrop"
  ]) {
    assert.match(source, new RegExp(`(?:async\\s+)?${method}\\(`, "u"), method);
  }
  assert.match(source, /async #dispatchInventoryIngress\(/u);
  assert.equal(source.match(/game\.rebreyaMain\s*=\s*moduleApi/gu)?.length, 1);
  assert.equal(source.match(/module\.api\s*=\s*moduleApi/gu)?.length, 1);
  assert.doesNotMatch(source, /InventoryIngressFilterApp|new\s+InventoryIngress.*Application/u);
  assert.doesNotMatch(source, /Hooks\.on\(["']createItem["'][\s\S]{0,300}inventoryIngress/iu);
});

test("grouped turn interception is installed before publishing the API and releases before recovery", async () => {
  const main = await readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
  const ready = main.slice(main.indexOf('Hooks.once("ready", async'));
  assert.match(main, /const REBREYA_GROUPED_COMBAT_ENABLED = false;/u);
  assert.match(main, /groupedEnabled: REBREYA_GROUPED_COMBAT_ENABLED/u);
  assert.match(ready, /if \(REBREYA_GROUPED_COMBAT_ENABLED\) \{\s*releaseGroupedCombat = moduleApi\.groupedCombatService\.holdUntilReady\(\);\s*registerGroupedCombatRuntime\(moduleApi\);/u);
  const positions = ["groupedCombatService.holdUntilReady()", "registerGroupedCombatRuntime(moduleApi)",
    "game.rebreyaMain = moduleApi", "registerCombatHooks(moduleApi)", "releaseGroupedCombat()", "groupedCombatService.reconcile(combat)"]
    .map(step => ready.indexOf(step));
  assert.ok(positions.every((position, i) => position >= 0 && (!i || position > positions[i-1])));
});
