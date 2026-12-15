import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";

// Git for Windows can check out text forwarders with CRLF. Compare their
// entire source, including the final newline, independently of checkout EOL.
const readForwarder = async url => (await readFile(url, "utf8")).replace(/\r\n/gu, "\n");

const RELEASED_CACHE_VERSION = "1\\.4\\.96";

test("shared files observed twice during startup use one runtime URL", async () => {
  const owners = new Set([
    "constants", "sha256", "item-value", "storage-trigger-service", "compendium-utils",
    "storage-transfer-ui", "storage-token-overlay", "durability-rules", "durability-item-presentation",
    "inventory-material-quantity", "weapon-mod-activities", "item-classification",
    "item-instance-documents", "storage-access", "active-effect-changes", "map-object-token-service",
    "durable-mutation-journal", "races-compendium", "midi-usage-card", "magic-item-classification",
    "glossary-compendium", "crosshairs", "durability-hooks"
  ]);
  const seen = new Map();
  for (const { path, source } of await readJavaScriptTree("../scripts/")) {
    for (const [, specifier, owner] of source.matchAll(/["'](\.{1,2}\/[^"'\n]*?([\w-]+)\.js(?:\?[^"'\n]*)?)["']/gu)) {
      if (!owners.has(owner)) continue;
      const url = new URL(specifier, `file:///module/${path}`);
      if (!seen.has(url.pathname)) seen.set(url.pathname, new Set());
      seen.get(url.pathname).add(url.search);
    }
  }
  assert.deepEqual(new Set([...seen.keys()].map(path => path.split("/").at(-1).slice(0, -3))), owners);
  const aliases = [...seen.entries()].filter(([, queries]) => queries.size !== 1)
    .map(([path, queries]) => [path, [...queries]]);
  assert.deepEqual(aliases, []);
});

test("manual dialogs load from the action which opens them", async () => {
  for (const [file, name] of [
    ["main.js", "durability-outcome-dialog"],
    ["data/implant-service.js", "implant-loadout-dialog"],
    ["integrations/dnd5e-sheet-extensions.js", "storage-journal-viewer"]
  ]) {
    const source = await readFile(new URL(`../scripts/${file}`, import.meta.url), "utf8");
    const imports = new RegExp(`import\\(\\s*["'][^"'\\n]*/${name}\\.js(?:\\?[^"'\\n]*)?["']\\s*\\)`, "u");
    const staticImports = new RegExp(`from\\s+["'][^"'\\n]*/${name}\\.js`, "u");
    assert.ok(imports.test(source), `${file}: load ${name} on demand`);
    assert.ok(!staticImports.test(source), `${file}: ${name} must be absent from the static imports`);
  }
});

test("player sync owners share the released cache key at every runtime import", async () => {
  const owners = new Set(["hero-doll-service", "socket-command-bus", "socket-command-scheduling", "privileged-mutation-gateway", "ui-refresh-coordinator"]);
  const seen = new Set();
  for (const { path, source } of await readJavaScriptTree("../scripts/")) {
    for (const [, specifier, owner] of source.matchAll(/["']([^"'\n]*\/(hero-doll-service|socket-command-bus|socket-command-scheduling|privileged-mutation-gateway|ui-refresh-coordinator)\.js(?:\?[^"'\n]*)?)["']/gu)) {
      assert.equal(new URL(specifier, `file:///module/${path}`).searchParams.get("v"), owner === "hero-doll-service" ? "1.5.105" : "1.5.3", `${path}: ${specifier}`);
      seen.add(owner);
    }
  }
  assert.deepEqual(seen, owners);
});

test("current release advances the module cache version", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.ok(readme.includes(`- Версия: \`${manifest.version}\`.`), "README release must match module.json");
  assert.ok(readme.includes(`\`${manifest.esmodules[0]}\``), "README entrypoint must match module.json");
  assert.equal(manifest.version, "1.6.55");
  assert.deepEqual(manifest.esmodules, [`scripts/main-${manifest.version}.js`]);
  const css = await readFile(new URL("../styles/main.css", import.meta.url), "utf8");
  for (const name of ["spell-storing-ring", "curse-eater"]) {
    assert.ok(css.includes(`@import url("./${name}.css?v=1.6.53");`), name);
  }
  for (const entry of [manifest.esmodules[0], "scripts/main-1.6.53.js", "scripts/main-1.6.52.js", "scripts/main-1.6.51.js", "scripts/main-1.6.50.js", "scripts/main-1.6.49.js", "scripts/main-1.6.48.js", "scripts/main-1.6.38.js", "scripts/main-1.6.37.js", "scripts/main-1.6.36.js", "scripts/main-1.6.35.js", "scripts/main-1.6.34.js", "scripts/main-1.6.33.js", "scripts/main-1.6.32.js", "scripts/main-1.6.16.js", "scripts/main-1.6.11.js", "scripts/main-1.6.3.js", "scripts/main-1.6.2.js", "scripts/main-1.5.107.js", "scripts/main-1.5.99.js", "scripts/main-1.5.86.js", "scripts/main-1.5.85.js", "scripts/main-1.5.84.js"]) {
    assert.equal((await readFile(new URL(`../${entry}`, import.meta.url), "utf8")).trim(), 'import "./main.js";');
  }
});

test("BG3 compatibility hook imports share the updated runtime cache key", async () => {
  for (const file of ["main.js", "settings.js"]) {
    const source = await readFile(new URL(`../scripts/${file}`, import.meta.url), "utf8");
    const specifier = source.match(/from ["'](\.\/hooks\.js\?[^"']+)["']/u)?.[1];
    assert.ok(specifier, `${file} imports canonical hooks`);
    assert.equal(new URL(specifier, "file:///scripts/").searchParams.get("v"), "1.6.38");
  }
});

test("clock, inventory and implant runtime owners each share one canonical module URL", async () => {
  const ownerPattern = /["']([^"'\n]*\/(?:group-context-service|group-state-repository|calendar-service|calendar-transition-coordinator|smalltime-compat|inventory-service|inventory-sync|inventory-app|inventory-crafting-view|travel-service|character-downtime-service|transport-group-drop|implant-service|implant-loadout-dialog)\.js(?:\?[^"'\n]*)?)["']/gu;
  const cacheKeys = new Map();
  let imports = 0;
  for (const { path, source } of await readJavaScriptTree("../scripts/")) {
    for (const [, specifier] of source.matchAll(ownerPattern)) {
      const url = new URL(specifier, `file:///module/${path}`);
      const owner=url.pathname.split("/").at(-1);
      if(!cacheKeys.has(owner))cacheKeys.set(owner,new Set());
      cacheKeys.get(owner).add(url.searchParams.get("v"));
      imports++;
    }
  }
  assert.ok(imports >= 12);
  const updatedKeys = new Map([
    ["inventory-app.js", "1.6.54"],
    ["inventory-crafting-view.js", "1.6.54"],
    ["inventory-service.js", "1.6.44"],
    ["inventory-sync.js", "1.6.44"],
    ["implant-service.js", "1.6.54"],
    ["implant-loadout-dialog.js", "1.6.54"],
    ["group-context-service.js", "1.5.90"],
    ["group-state-repository.js", "1.5.90"],
    ["calendar-service.js", "1.5.90"],
    ["calendar-transition-coordinator.js", "1.6.29"],
    ["smalltime-compat.js", "1.5.82"]
  ]);
  for (const [owner, keys] of cacheKeys) assert.deepEqual(keys, new Set([updatedKeys.get(owner) ?? "1.4.377"]), owner);
});

test("cached 1.4 manifests retain loadable entrypoints", async () => {
  for (let version = 322; version <= 400; version++) {
    const path = `../scripts/main-1.4.${version}.js`;
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    assert.equal(source.trim(), 'import "./main.js";', path);
  }
});

test("alchemy automation graph uses the current release cache key", async () => {
  const [mainSource, compendiumSource] = await Promise.all([
    readFile(new URL("../scripts/main.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/data/alchemy-compendium.js", import.meta.url), "utf8")
  ]);

  assert.match(mainSource, /alchemy-compendium\.js\?v=1\.5\.72/u);
  assert.match(compendiumSource, /alchemy-automation\.js\?v=1\.5\.11/u);
});

async function readCanonicalEntrypointSource() {
  return readFile(new URL("../scripts/main.js", import.meta.url), "utf8");
}

async function readJavaScriptTree(relativeDirectory) {
  const root = new URL(relativeDirectory, import.meta.url);
  const files = [];

  async function visit(directory, relativePath = "") {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const entryPath = new URL(entry.name, directory.href.endsWith("/") ? directory : new URL(`${directory.href}/`));
      const relativeEntryPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await visit(new URL(`${entryPath.href}/`), relativeEntryPath);
      }
      else if (entry.isFile() && entry.name.endsWith(".js")) {
        files.push({
          path: `${relativeDirectory.replace(/^\.\.\//u, "")}${relativeEntryPath}`,
          source: await readFile(entryPath, "utf8")
        });
      }
    }
  }

  await visit(root);
  return files;
}

test("module manifest enables the Foundry module socket namespace", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));

  assert.equal(manifest.socket, true);
});

test("module manifest exposes only native subclass Items for Craftsman", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));

  for (const type of ["research", "specialty"]) {
    assert.equal(manifest.documentTypes.Item[type], undefined);
  }
  await assert.rejects(
    readFile(new URL("../scripts/integrations/craftsman-archetype-types.js", import.meta.url), "utf8"),
    { code: "ENOENT" }
  );
});

test("module manifest declares the physical Craftsman gadget Item type", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));

  assert.deepEqual(manifest.documentTypes.Item.gadget, {
    htmlFields: ["description.value", "description.chat"]
  });
});

test("module manifest exposes the Lootgen template Item subtype", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.documentTypes.Item["lootgen-template"], {});
  assert.equal(manifest.esmodules[0], `scripts/main-${manifest.version}.js`);
});

test("module manifest loads an unpinned canonical entrypoint for page-refresh updates", async () => {
  const manifestUrl = new URL("../module.json", import.meta.url);
  const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));
  const [entrypoint] = manifest.esmodules;

  assert.equal(manifest.version, "1.6.55");
  assert.deepEqual(manifest.esmodules, [`scripts/main-${manifest.version}.js`]);
  assert.doesNotMatch(entrypoint, /[?#]/u);

  const entrypointSource = await readForwarder(new URL(entrypoint, manifestUrl));
  assert.equal(entrypointSource, 'import "./main.js";\n');
});

test("Lootgen window import uses the current template editing cache version", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();

  assert.match(entrypointSource, /lootgen-app\.js\?v=1\.6\.9/u);
});

test("glossary and feat-link owners preserve their released cache key", async () => {
  const version = "1\\.4\\.317";
  const [
    mainSource,
    featsSource,
    indexSource,
    glossarySource,
    sheetSource,
    statusPresentationSource,
    performerSource
  ] = await Promise.all([
    readFile(new URL("../scripts/main.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/data/feats-compendium.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/data/compendium-item-reference-index.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/data/glossary-compendium.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/integrations/dnd5e-sheet-status-references.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/combat/performer-automation-service.js", import.meta.url), "utf8")
  ]);

  for (const [source, owner, ownerVersion = version] of [
    [mainSource, "feats-compendium", "1\\.6\\.51"],
    [mainSource, "glossary-compendium", "1\\.4\\.330"],
    [mainSource, "actions-compendium", "1\\.6\\.22"],
    [featsSource, "compendium-item-reference-index"],
    [featsSource, "feat-reference-linker"],
    [featsSource, "actions-compendium", "1\\.6\\.22"],
    [featsSource, "glossary-compendium", "1\\.4\\.330"],
    [featsSource, "constants", null],
    [indexSource, "feat-reference-linker"],
    [indexSource, "constants", null],
    [glossarySource, "status-reference-data"],
    [glossarySource, "constants", null],
    [sheetSource, "dnd5e-sheet-status-references"],
    [statusPresentationSource, "status-reference-data"],
    [performerSource, "feats-compendium", "1\\.6\\.51"]
  ]) {
    const cacheKey = ownerVersion ? `\\?v=${ownerVersion}` : "";
    assert.match(source, new RegExp(`${owner}\\.js${cacheKey}["']`, "u"), owner);
  }
});

test("canonical entrypoint cache-busts the player-list inventory token launcher", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();

  assert.match(
    entrypointSource,
    /from "\.\/hooks\.js\?v=1\.6\.38";/u
  );
  assert.match(
    entrypointSource,
    /game\.rebreyaMain = moduleApi;[\s\S]*?refreshPlayerInventoryQuickButton\(moduleApi\);/u
  );
  assert.match(
    entrypointSource,
    /Hooks\.once\("init"[\s\S]*?publishPanelToolApi\(game\.modules\.get\(MODULE_ID\)\);/u
  );
});

test("production wiring uses native Craftsman advancement and lifecycle without actor migration", async () => {
  const [entrypointSource, sheetSource] = await Promise.all([
    readCanonicalEntrypointSource(),
    readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js", import.meta.url), "utf8")
  ]);

  assert.match(
    sheetSource,
    /import \{ registerCraftsmanSubclassAdvancements \} from "\.\/craftsman-subclass-advancements\.js";/u
  );
  assert.match(
    sheetSource,
    /import \{ registerCraftsmanMultiSubclassIntegration \} from "\.\/craftsman-multi-subclass\.js";/u
  );
  assert.match(
    sheetSource,
    /registerCraftsmanClassCardIntegration,\s+registerCraftsmanTidyContent\s+\} from "\.\/craftsman-archetype-sheet\.js\?v=1\.4\.109-native-standard";/u
  );
  assert.match(sheetSource, /registerCraftsmanSubclassAdvancements\(\);/u);
  assert.match(sheetSource, /registerCraftsmanMultiSubclassIntegration\(\);/u);
  assert.match(sheetSource, /registerCraftsmanClassCardIntegration\(CharacterActorSheet\);/u);
  assert.match(sheetSource, /registerCraftsmanTidyContent\(\);/u);

  assert.doesNotMatch(entrypointSource, /CraftsmanSubclassMigrationService/u);
  assert.doesNotMatch(entrypointSource, /craftsmanSubclassMigration/u);
  assert.doesNotMatch(entrypointSource, /migrateWorldActors/u);
  await assert.rejects(
    readFile(new URL("../scripts/data/craftsman-subclass-migration.js", import.meta.url), "utf8"),
    { code: "ENOENT" }
  );
});

test("production registers the hidden GiantTribe advancement before race compendiums are materialized", async () => {
  const [entrypointSource, sheetSource, advancementSource, automationSource] = await Promise.all([
    readCanonicalEntrypointSource(),
    readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/integrations/giant-tribe-advancement.js", import.meta.url), "utf8"),
    readFile(new URL("../scripts/combat/race-automation-service.js", import.meta.url), "utf8")
  ]);

  assert.match(
    sheetSource,
    /import \{ registerGiantTribeAdvancement \} from "\.\/giant-tribe-advancement\.js\?v=1\.5\.70";/u
  );
  assert.match(
    sheetSource,
    /extendDnd5eItemTypes[\s\S]*?registerGiantTribeAdvancement\(\);/u
  );
  assert.match(
    entrypointSource,
    /dnd5e-sheet-extensions\.js\?v=1\.6\.54/u
  );
  assert.match(
    entrypointSource,
    /data\/races-compendium\.js\?v=1\.4\.330/u
  );
  assert.match(
    advancementSource,
    /race-automation-service\.js\?v=1\.5\.70/u
  );
  assert.match(
    automationSource,
    /data\/races-compendium\.js\?v=1\.4\.330/u
  );
});

test("production does not register legacy Craftsman choice advancements", async () => {
  const productionFiles = await readJavaScriptTree("../scripts/");

  for (const legacyType of ["ResearchChoice", "SpecialtyChoice"]) {
    const references = productionFiles.filter(({ source }) => source.includes(legacyType));
    assert.deepEqual(references.map(({ path }) => path), [], `${legacyType} must not exist in production`);
  }
});

test("production has no preload, sheet part, or template reference to retired Craftsman templates", async () => {
  const productionFiles = await readJavaScriptTree("../scripts/");
  const manifestSource = await readFile(new URL("../module.json", import.meta.url), "utf8");
  const templateNames = [
    "craftsman-archetypes.hbs",
    "craftsman-archetypes-standard.hbs",
    "craftsman-character-features.hbs",
    "craftsman-actor-classes.hbs"
  ];

  for (const templateName of templateNames) {
    assert.equal(
      productionFiles.some(({ source }) => source.includes(templateName)),
      false,
      templateName
    );
    assert.equal(manifestSource.includes(templateName), false, templateName);
    await assert.rejects(readFile(new URL(`../templates/${templateName}`, import.meta.url), "utf8"), { code: "ENOENT" });
  }
  assert.equal(
    productionFiles.some(({ source }) => /craftsmanArchetypes/u.test(source)),
    false,
    "retired craftsmanArchetypes sheet part"
  );
});

test("production has no legacy Craftsman compendium retirement path", async () => {
  const productionFiles = await readJavaScriptTree("../scripts/");
  const literalReferences = productionFiles.filter(({ source }) => source.includes("rebreya-craftsman-archetypes"));
  const constantReferences = productionFiles.filter(({ source }) => (
    source.includes("LEGACY_CRAFTSMAN_ARCHETYPES_COMPENDIUM_NAME")
  ));
  const classesSource = await readFile(new URL("../scripts/data/classes-compendium.js", import.meta.url), "utf8");

  assert.deepEqual(literalReferences.map(({ path }) => path), []);
  assert.deepEqual(constantReferences.map(({ path }) => path), []);
  assert.doesNotMatch(classesSource, /retireLegacyCraftsmanArchetypesPack|syncCraftsmanArchetypesPack/u);
});

test("current entrypoint cache-busts the changed craft durability and transfer graph", async () => {
  const canonicalSource = await readCanonicalEntrypointSource();
  const traderServiceSource = await readFile(new URL("../scripts/data/trader-service.js", import.meta.url), "utf8");
  const durabilityServiceSource = await readFile(new URL("../scripts/data/durability-service.js", import.meta.url), "utf8");
  const durabilityHooksSource = await readFile(new URL("../scripts/integrations/durability-hooks.js", import.meta.url), "utf8");
  const nativeObjectDurabilitySource = await readFile(
    new URL("../scripts/data/native-object-durability-service.js", import.meta.url),
    "utf8"
  );
  const inventoryServiceSource = await readFile(new URL("../scripts/data/inventory-service.js", import.meta.url), "utf8");
  const lootgenAppSource = await readFile(new URL("../scripts/ui/lootgen-app.js", import.meta.url), "utf8");
  const lootgenGeneratorSource = await readFile(new URL("../scripts/data/lootgen-generator.js", import.meta.url), "utf8");
  const groundPileServiceSource = await readFile(
    new URL("../scripts/data/storage-ground-pile-service.js", import.meta.url),
    "utf8"
  );
  const storageServiceSource = await readFile(new URL("../scripts/data/storage-service.js", import.meta.url), "utf8");
  const storageCommandSource = await readFile(new URL("../scripts/data/storage-command-service.js", import.meta.url), "utf8");
  const storageAppSource = await readFile(new URL("../scripts/ui/storage-app.js", import.meta.url), "utf8");
  const sheetSource = await readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js", import.meta.url), "utf8");
  const materializerSource = await readFile(new URL("../scripts/data/corpse-storage-materializer.js", import.meta.url), "utf8");
  const storageTokenHooksSource = await readFile(new URL("../scripts/integrations/storage-token-hooks.js", import.meta.url), "utf8");

  assert.match(
    canonicalSource,
    /integrations\/dnd5e-sheet-extensions\.js\?v=1\.6\.54/u
  );
  assert.match(sheetSource, /\.\/universal-belt\.js\?v=1\.5\.72/u);

  for (const importPath of [
    "data/trader-service.js?v=1.6.54",
    "data/downtime-service.js?v=1.5.71",
    "data/inventory-service.js?v=1.6.44",
    "data/inventory-ingress-descriptor.js?v=1.4.396",
    "data/durability-service.js?v=1.4.154-corpse-storage-broken-name",
    "data/corpse-storage-materializer.js?v=1.5.74",
    "data/native-object-durability-service.js?v=1.5.48",
    "data/crafting-service.js?v=1.6.32",
    "data/craft-downtime-service.js?v=1.4.96-craft-calendar",
    "data/calendar-transition-coordinator.js?v=1.6.29",
    "integrations/durability-hooks.js?v=1.6.28",
    "data/storage-trigger-service.js?v=1.4.197-door-trigger-target",
    "integrations/storage-token-hooks.js?v=1.5.68",
    "integrations/inventory-sync.js?v=1.6.44",
    "ui/lootgen-chat.js?v=1.5.69",
    "integrations/dfreds-exhaustion-icons.js?v=1.5.69",
    "data/gear-compendium.js?v=1.6.29",
    "data/storage-open-sound-service.js?v=1.4.145-coin-icons-storage-sound",
    "data/storage-service.js?v=1.5.75",
    "data/storage-access.js?v=1.4.197-door-trigger-target",
    "data/builtin-storage-actor-service.js?v=1.5.68",
    "data/storage-ground-pile-service.js?v=1.5.91",
    "data/storage-container-item-service.js?v=1.5.91",
    "data/storage-deposit-source.js?v=1.5.91",
    "data/storage-command-service.js?v=1.6.22",
    "integrations/storage-transfer-drop.js?v=1.4.396",
    "integrations/storage-token-drop.js?v=1.5.91"
  ]) {
    assert.equal(canonicalSource.includes(importPath), true, importPath);
  }
  assert.match(traderServiceSource, /gear-icon-resolver\.js\?v=1\.4\.327/u);
  assert.equal(
    durabilityServiceSource.includes("durability-rules.js?v=1.4.195-storage-row-broken"),
    true,
    "durability rule changes need their own browser module cache key"
  );
  assert.equal(
    durabilityHooksSource.includes("data/storage-object-kind.js?v=1.5.19"),
    true,
    "corpse object classification changes need their own browser module cache key"
  );
  assert.equal(
    nativeObjectDurabilitySource.includes("storage-object-kind.js?v=1.5.19"),
    true,
    "native object resolution must share the corpse-safe classifier"
  );
  for (const [source, importPath] of [
    [inventoryServiceSource, "lootgen-durability.js?v=1.4.154-corpse-storage-broken-name"],
    [lootgenAppSource, "data/lootgen-durability.js?v=1.4.154-corpse-storage-broken-name"],
    [lootgenAppSource, "data/lootgen-generator.js?v=1.4.396"],
    [lootgenGeneratorSource, "lootgen-durability.js?v=1.4.154-corpse-storage-broken-name"]
  ]) {
    assert.equal(source.includes(importPath), true, importPath);
  }
  assert.equal(
    groundPileServiceSource.includes("storage-pile-presentation.js?v=1.5.91"),
    true,
    "ground-pile presentation changes need their own browser module cache key"
  );
  assert.equal(
    canonicalSource.includes("storage-ground-pile-service.js?v=1.5.91"),
    true,
    "ground-pile token layout changes need their own browser module cache key"
  );
  const corpseTargetCacheKey = "storage-corpse-target.js?v=1.5.19";
  for (const source of [canonicalSource, storageServiceSource, storageCommandSource, materializerSource, storageTokenHooksSource]) {
    assert.equal(source.includes(corpseTargetCacheKey), true, "corpse target owners must share one browser module URL");
  }

  assert.match(
    canonicalSource,
    /import\("\.\/ui\/lootgen-app\.js\?v=1\.6\.9"\)/u
  );
  assert.match(
    canonicalSource,
    /storage-app\.js\?v=1\.6\.22/u
  );
  assert.match(storageCommandSource, /journal-record-item\.js\?v=1\.4\.217-journal-record-items/u);
  assert.match(storageAppSource, /storage-journal-viewer\.js\?v=1\.4\.221-journal-readonly-dialog/u);
  assert.match(sheetSource, /journal-record-item\.js\?v=1\.4\.217-journal-record-items/u);
  assert.match(sheetSource, /storage-journal-viewer\.js\?v=1\.4\.221-journal-readonly-dialog/u);
  assert.match(
    traderServiceSource,
    /engine\/trader-engine\.js\?v=1\.5\.49/u
  );
});

test("module keeps recent published entrypoint URLs as canonical compatibility forwarders", async () => {
  const manifestUrl = new URL("../module.json", import.meta.url);
  const manifest = JSON.parse(await readFile(manifestUrl, "utf8"));

  assert.deepEqual(manifest.esmodules, [`scripts/main-${manifest.version}.js`]);

  for (const fileName of ["main-1.4.98.js", "main-1.4.99.js", "main-1.4.100.js"]) {
    const forwarderSource = await readForwarder(new URL(`../scripts/${fileName}`, import.meta.url));

    assert.equal(
      forwarderSource,
      [
        "// @rebreya-role legacy-entrypoint-compatibility-forwarder",
        'import "./main.js";',
        ""
      ].join("\n"),
      fileName
    );
    assert.doesNotMatch(forwarderSource, /\?v=/u, `${fileName} must not instantiate a second composition root`);
  }
});

test("module keeps immediately previous entrypoints unpinned for page-refresh updates", async () => {
  for (const fileName of ["main-1.4.194.js", "main-1.4.195.js"]) {
    const forwarderSource = await readForwarder(new URL(`../scripts/${fileName}`, import.meta.url));

    assert.equal(forwarderSource, 'import "./main.js";\n', fileName);
  }
});

test("the currently running 1.4.122 entrypoint forwards to the fixed storage graph", async () => {
  const source = await readForwarder(new URL("../scripts/main-1.4.122.js", import.meta.url));

  assert.equal(
    source,
    [
      "// @rebreya-role versioned-entrypoint-cache-forwarder",
      'export * from "./main.js?v=1.4.123-storage-ground-item-transfer";',
      ""
    ].join("\n")
  );
});

test("the 1.4.123 entrypoint forwards to the immediate storage-token drop graph", async () => {
  const source = await readForwarder(new URL("../scripts/main-1.4.123.js", import.meta.url));

  assert.equal(
    source,
    [
      "// @rebreya-role versioned-entrypoint-cache-forwarder",
      'export * from "./main.js?v=1.4.126-native-container-copies";',
      ""
    ].join("\n")
  );
});

test("the currently running 1.4.124 entrypoint forwards to the immediate storage-token drop graph", async () => {
  const source = await readForwarder(new URL("../scripts/main-1.4.124.js", import.meta.url));

  assert.equal(
    source,
    [
      "// @rebreya-role versioned-entrypoint-cache-forwarder",
      'export * from "./main.js?v=1.4.126-native-container-copies";',
      ""
    ].join("\n")
  );
});

test("the 1.4.125 entrypoint forwards to the native-container copy graph", async () => {
  const source = await readForwarder(new URL("../scripts/main-1.4.125.js", import.meta.url));

  assert.equal(
    source,
    [
      "// @rebreya-role versioned-entrypoint-cache-forwarder",
      'export * from "./main.js?v=1.4.126-native-container-copies";',
      ""
    ].join("\n")
  );
});

test("module entrypoint cache-busts the current combat status service", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();

  assert.match(
    entrypointSource,
    /combat\/status-service\.js\?v=1\.6\.52/u
  );
});

test("canonical module entrypoint owns the live composition root", async () => {
  const canonicalSource = await readCanonicalEntrypointSource();

  assert.match(canonicalSource, /@rebreya-role canonical-composition-root/u);
  assert.match(canonicalSource, /export class RebreyaMainModule/u);
});

test("durability service and its persisted mutation journal are wired into the live module", async () => {
  const canonicalSource = await readCanonicalEntrypointSource();
  const constantsModule = await import("../scripts/constants.js");

  assert.equal(constantsModule.DURABILITY_UPDATED_HOOK, "rebreya-main.durabilityUpdated");
  assert.equal(constantsModule.SETTINGS_KEYS.DURABILITY_MUTATION_JOURNAL, "durabilityMutationJournal");
  assert.match(canonicalSource, /import \{ DurabilityService \} from "\.\/data\/durability-service\.js\?v=1\.4\.154-corpse-storage-broken-name";/u);
  assert.match(canonicalSource, /this\.inventoryService = new InventoryService\(this\);\s+this\.durabilityService = new DurabilityService\(this\);/u);
  assert.match(canonicalSource, /game\.settings\.register\(MODULE_ID, SETTINGS_KEYS\.DURABILITY_MUTATION_JOURNAL,/u);
  for (const method of ["initializeItem", "damageItem", "breakItem", "destroyItem", "getDurability", "isBroken"]) {
    assert.match(canonicalSource, new RegExp(`\\n  ${method}\\(item`, "u"));
  }
});

test("canonical entrypoint has no Item Piles integration lifecycle", async () => {
  const canonicalSource = await readCanonicalEntrypointSource();

  assert.doesNotMatch(canonicalSource, /item.?piles|itempiles/iu);
});

test("legacy settings relay is an explicit deprecated compatibility boundary", async () => {
  const compatibilitySymbols = [
    "SOCKET_EVENT_SET_SETTING",
    "SOCKET_EVENT_SET_SETTING_RESULT",
    "handleSettingsUpdateSocketResponse",
    "requestSettingsUpdate"
  ].sort();
  const settingsSource = await readFile(new URL("../scripts/settings.js", import.meta.url), "utf8");

  assert.doesNotMatch(settingsSource, /pendingSettingUpdates|function\s+(?:handleSettingsUpdateSocketResponse|requestSettingsUpdate)/u);
  assert.match(settingsSource, /from "\.\/legacy\/settings-socket-relay\.js";/u);

  const [settingsModule, legacyModule, legacySource] = await Promise.all([
    import("../scripts/settings.js"),
    import("../scripts/legacy/settings-socket-relay.js"),
    readFile(new URL("../scripts/legacy/settings-socket-relay.js", import.meta.url), "utf8")
  ]);

  assert.deepEqual(Object.keys(legacyModule).sort(), compatibilitySymbols);
  assert.deepEqual(Object.keys(settingsModule).sort(), [...compatibilitySymbols, "registerSettings"].sort());
  for (const symbol of compatibilitySymbols) {
    assert.equal(settingsModule[symbol], legacyModule[symbol]);
  }
  assert.equal(Array.from(legacySource.matchAll(/@deprecated/gu)).length, compatibilitySymbols.length);
});

test("legacy settings relay fails closed when a world-setting socket is unavailable", async () => {
  const originalGame = globalThis.game;
  globalThis.game = {
    user: { id: "player-1", isGM: false },
    settings: {
      settings: new Map([["rebreya.groupState", { scope: "world" }]]),
      set() {
        throw new Error("world setting must not be written locally");
      }
    },
    socket: {}
  };

  try {
    const { requestSettingsUpdate } = await import("../scripts/settings.js");

    await assert.rejects(
      requestSettingsUpdate("groupState", { version: 1 }),
      (error) => error?.code === "raw-setting-disabled" && error?.message === "raw-setting-disabled"
    );
  }
  finally {
    if (originalGame === undefined) {
      delete globalThis.game;
    }
    else {
      globalThis.game = originalGame;
    }
  }
});

test("module stylesheet cache bust loads the current inventory interaction styles", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();

  assert.match(entrypointSource, /const MODULE_STYLE_VERSION = "1\.6\.32";/u);
  assert.match(entrypointSource, /const stylesheetHref = `\$\{MODULE_STYLE_PATH\}\?v=\$\{encodeURIComponent\(MODULE_STYLE_VERSION\)\}`;/u);
  assert.doesNotMatch(entrypointSource, /module\?\.version\s*\?\?/u);
});

test("the primary stylesheet loads combat turn titles even with an older manifest", async () => {
  const manifest = JSON.parse(await readFile(new URL("../module.json", import.meta.url), "utf8"));
  const primaryStyles = await readFile(new URL("../styles/main.css", import.meta.url), "utf8");
  const titleStyles = await readFile(new URL("../styles/combat-turn-title.css", import.meta.url), "utf8");
  assert.deepEqual(manifest.styles, ["styles/main.css"]);
  assert.match(primaryStyles, /^@import url\("\.\/combat-turn-title\.css\?v=1\.5\.83"\);/u);
  assert.match(titleStyles, /\.rm-combat-turn-title\s*\{\s*position: fixed;/u);
});

test("module entrypoint cache-busts the shared magic weapon icon graph", async () => {
  const [entrypointSource, templateSource] = await Promise.all([
    readCanonicalEntrypointSource(),
    readFile(new URL("../scripts/integrations/magic-weapon-template.js", import.meta.url), "utf8")
  ]);

  assert.match(entrypointSource, /registerMagicWeaponTemplateHook/u);
  assert.match(
    entrypointSource,
    /magic-weapon-template\.js\?v=1\.5\.97/u,
  );
  assert.match(templateSource, /data\/gear-compendium\.js\?v=1\.6\.29/u);
  assert.match(entrypointSource, /registerMagicWeaponTemplateHook\(moduleApi\)/u);
});

test("gear compendium import uses the current clothing projection cache bust", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();

  assert.match(
    entrypointSource,
    /gear-compendium\.js\?v=1\.6\.29/u,
  );
});

test("combat automation imports preserve their released cache busts", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();
  const statusServiceSource = await readFile(new URL("../scripts/combat/status-service.js", import.meta.url), "utf8");
  const escapedVersion = RELEASED_CACHE_VERSION;

  assert.match(
    entrypointSource,
    /combat\/hooks\.js\?v=1\.6\.52(?=["'])/u,
  );
  assert.match(entrypointSource, /curse-eater-automation-service\.js\?v=1\.6\.51(?=["'])/u);
  assert.match(
    entrypointSource,
    /attack-service\.js\?v=1\.6\.52(?=["'])/u,
  );
  assert.match(
    entrypointSource,
    /environment-automation-service\.js\?v=1\.5\.46/u,
  );
  assert.match(
    entrypointSource,
    /mechanus-rolls\.js\?v=1\.4\.140-mechanus-dnd5e-activity-repair/u,
  );
  assert.match(
    entrypointSource,
    /status-service\.js\?v=1\.6\.52/u,
  );
  assert.match(
    entrypointSource,
    /sorcerer-automation-service\.js\?v=1\.6\.3(?=["'])/u,
  );
  assert.match(
    statusServiceSource,
    new RegExp(`status-definitions\\.js\\?v=${escapedVersion}-surrounded-ac`, "u"),
  );
});

test("character size automation is wired into module initialization and combat hooks", async () => {
  const [entrypointSource, hooksSource] = await Promise.all([
    readCanonicalEntrypointSource(),
    readFile(new URL("../scripts/combat/hooks.js", import.meta.url), "utf8")
  ]);

  assert.match(
    entrypointSource,
    /import \{ SizeAutomationService \} from "\.\/combat\/size-automation-service\.js\?v=[^"]+";/u
  );
  assert.match(entrypointSource, /this\.sizeAutomationService = new SizeAutomationService\(this\);/u);
  assert.match(entrypointSource, /await this\.sizeAutomationService\.initialize\(\);/u);
  assert.match(hooksSource, /const hasSizeService = Boolean\(moduleApi\?\.sizeAutomationService\);/u);
  assert.match(hooksSource, /Hooks\.on\("updateActor"[\s\S]+handleActorUpdated/u);
  assert.match(hooksSource, /Hooks\.on\("createActiveEffect"[\s\S]+handleActiveEffectChanged/u);
  assert.match(hooksSource, /Hooks\.on\("deleteActiveEffect"[\s\S]+handleActiveEffectChanged/u);
  assert.match(hooksSource, /sizeAutomationService\.syncActor/u);
});

test("paladin dogma automation is constructed and routed through the current combat hooks import", async () => {
  const [entrypointSource, hooksSource] = await Promise.all([
    readCanonicalEntrypointSource(),
    readFile(new URL("../scripts/combat/hooks.js", import.meta.url), "utf8")
  ]);

  assert.match(
    entrypointSource,
    /import \{ PaladinDogmaAutomationService \} from "\.\/combat\/paladin-dogma-automation-service\.js\?v=1\.4\.111-paladin-dogmas";/u
  );
  assert.match(
    entrypointSource,
    /combat\/hooks\.js\?v=1\.6\.52(?=["'])/u
  );
  assert.match(
    entrypointSource,
    /this\.paladinDogmaAutomationService = new PaladinDogmaAutomationService\(this\);/u
  );
  assert.match(
    hooksSource,
    /const hasPaladinDogmaService = Boolean\(moduleApi\?\.paladinDogmaAutomationService\);/u
  );
  assert.match(
    hooksSource,
    /paladinDogmaAutomationService\.handleCreatedItem\(item, options, userId\)/u
  );
  assert.match(
    hooksSource,
    /paladinDogmaAutomationService\.handleUpdatedItem\(item, changed, options, userId\)/u
  );
});

test("owned race and Giant Tribe configuration is wired to create and sheet repair hooks", async () => {
  const [entrypointSource, hooksSource] = await Promise.all([
    readCanonicalEntrypointSource(),
    readFile(new URL("../scripts/combat/hooks.js", import.meta.url), "utf8")
  ]);

  assert.match(entrypointSource, /race-automation-service\.js\?v=1\.5\.70/u);
  assert.match(
    hooksSource,
    /moduleApi\.raceAutomationService\.handleCreatedItem\(item, options, userId\)/u
  );
  assert.match(hooksSource, /moduleApi\.raceAutomationService\.repairActor\(actor\)/u);
  assert.match(hooksSource, /CHARACTER_SHEET_RENDER_HOOKS/u);
});

test("held item integrations preserve their released cache bust", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();
  const sheetSource = await readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js", import.meta.url), "utf8");
  const attackSource = await readFile(new URL("../scripts/combat/attack-service.js", import.meta.url), "utf8");
  const escapedVersion = RELEASED_CACHE_VERSION;

  assert.match(
    entrypointSource,
    /dnd5e-sheet-extensions\.js\?v=1\.6\.54/u,
  );
  assert.match(
    entrypointSource,
    /attack-service\.js\?v=1\.6\.52(?=["'])/u,
  );
  assert.match(
    sheetSource,
    /held-items\.js\?v=1\.5\.29/u,
  );
  assert.match(
    attackSource,
    /held-items\.js\?v=1\.5\.29/u,
  );
});

test("automatic owned magic item sync cache-busts its live service graph", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();
  const compendiumSource = await readFile(
    new URL("../scripts/data/magic-items-compendium.js", import.meta.url),
    "utf8"
  );

  assert.match(
    entrypointSource,
    /magic-items-compendium\.js\?v=1\.6\.50/u
  );
  assert.match(
    entrypointSource,
    /grapple-placement-preview\.js\?v=1\.5\.59/u
  );
  assert.match(
    compendiumSource,
    /magic-item-embedded-sync\.js\?v=1\.6\.50/u
  );
  assert.match(compendiumSource, /magicItem\.js\?v=1\.5\.49/u);
});

test("item upgrade service and sheet integration preserve their released cache bust", async () => {
  const entrypointSource = await readCanonicalEntrypointSource();
  const sheetSource = await readFile(new URL("../scripts/integrations/dnd5e-sheet-extensions.js", import.meta.url), "utf8");
  const escapedVersion = "1\\.6\\.9";

  assert.match(
    entrypointSource,
    /item-upgrade-service\.js\?v=1\.6\.9/u,
  );
  assert.match(entrypointSource, /this\.itemUpgradeService = new ItemUpgradeService\(this\)/u);
  assert.match(entrypointSource, /installItemUpgrade\(hostItem, upgradeItem, options = \{\}\)/u);
  assert.match(entrypointSource, /removeItemUpgrade\(hostItem, upgradeItemOrId\)/u);
  assert.match(entrypointSource, /setItemUpgradeCapacity\(hostItem, capacity\)/u);
  assert.match(
    sheetSource,
    new RegExp(`item-upgrade-sheet\\.js\\?v=${escapedVersion}`, "u"),
  );
  assert.match(sheetSource, /item-mods-tab\.hbs/u);
  assert.match(sheetSource, /bindItemUpgradeSheet\(root, app, moduleApi/u);
  assert.match(sheetSource, /bindItemUpgradeInventoryRows\(root, \{ actor, app, moduleApi, rerenderActorSheet \}/u);
  assert.match(sheetSource, /registerItemUpgradeFilterHook/u);
  assert.match(sheetSource, /registerItemUpgradeFilterHook\(\)/u);
  assert.match(sheetSource, /hideInstalledUpgradeInventoryRows\(root, actor\)/u);
});

test("personal, inventory and GM windows load the scoped theme and current code", async () => {
  const css = await readFile(new URL("../styles/main.css", import.meta.url), "utf8");
  for (const name of ["alchemy-crafting","inventory-workspace","gm-workspace","personal-actions"]) {
    assert.ok(css.includes('./' + name + '.css?v=1.6.54'), name);
    await readFile(new URL("../styles/" + name + ".css", import.meta.url), "utf8");
  }
  const source = await readCanonicalEntrypointSource();
  for (const name of ["alchemy-crafting-app","treat-wounds-dialog"]) assert.ok(source.includes(name+".js?v=1.6.54"), name);
});
