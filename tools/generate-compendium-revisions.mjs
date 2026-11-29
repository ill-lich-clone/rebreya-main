import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SourceTextModule } from "node:vm";
import { COMPENDIUM_SYNC_GROUPS } from "../scripts/data/compendium-sync-groups.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const manifest = path.join(root, "data/compendium-revisions.json");
const files = new Map();

async function readSource(relative) {
  if (!files.has(relative)) {
    const contents = (await readFile(path.join(root, relative), "utf8")).replaceAll("\r\n", "\n");
    let imports = [];
    if (relative.endsWith(".js")) {
      const module = new SourceTextModule(contents);
      const specifiers = module.moduleRequests?.map(({ specifier }) => specifier) ?? module.dependencySpecifiers;
      imports = specifiers.map((specifier) => specifier.split("?")[0])
        .filter((specifier) => specifier.startsWith("."));
    }
    files.set(relative, { contents, imports });
  }
  return files.get(relative);
}

async function addSources(relative, visited) {
  if (visited.has(relative)) return;
  visited.add(relative);
  const { imports } = await readSource(relative);
  for (const specifier of imports) {
    await addSources(path.posix.join(path.posix.dirname(relative), specifier), visited);
  }
}

async function iconNames() {
  const dir = path.join(root, "templates/icons");
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  return files.filter((file) => file.isFile() && /\.(?:webp|png|jpe?g|svg|avif)$/iu.test(file.name))
    .map((file) => path.relative(dir, path.join(file.parentPath, file.name)).split(path.sep).join("/"))
    .sort();
}

const icons = JSON.stringify(await iconNames());
const revisions = {};
for (const group of COMPENDIUM_SYNC_GROUPS) {
  const visited = new Set();
  await addSources(`scripts/data/${group.id}-compendium.js`, visited);
  for (const asset of group.assets ?? []) await addSources(asset, visited);
  const hash = createHash("sha256");
  hash.update(JSON.stringify(group));
  for (const source of [...visited].sort()) {
    hash.update(JSON.stringify([source, files.get(source).contents]));
  }
  if (group.icons) hash.update(icons);
  revisions[group.id] = hash.digest("hex");
}
const generated = `${JSON.stringify({ version: 1, revisions }, null, 2)}\n`;
if (process.argv.includes("--check")) {
  const current = (await readFile(manifest, "utf8")).replaceAll("\r\n", "\n");
  if (current !== generated) throw new Error("Run node --experimental-vm-modules tools/generate-compendium-revisions.mjs");
} else {
  await writeFile(manifest, generated);
}
