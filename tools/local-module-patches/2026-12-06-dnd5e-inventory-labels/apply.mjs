import { copyFile, readFile, rename, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { resolve } from "node:path";

const [systemPath, mode] = process.argv.slice(2);
if (!systemPath || (mode && mode !== "--check")) throw new Error("Use: node apply.mjs <dnd5e system directory> [--check]");

const manifest = JSON.parse(await readFile(resolve(systemPath, "system.json"), "utf8"));
if (manifest.id !== "dnd5e" || manifest.version !== "6.0.6") throw new Error("Expected dnd5e 6.0.6");

const bundle = resolve(systemPath, "dnd5e.mjs");
const source = await readFile(bundle, "utf8");
const original = "const descriptor = { key: opt.value, label: opt.innerText, ...opt.dataset };";
const optimized = original.replace("opt.innerText", "opt.textContent");
const parser = "#parseControlOptions(list) {";
const offset = source.indexOf(parser);
if (offset < 0) throw new Error("Expected dnd5e option parser");
const section = source.slice(offset, offset + 400);
if (section.includes(optimized)) {
  console.log("The dnd5e inventory label patch is already applied.");
} else {
  if (!section.includes(original) || source.split(original).length !== 2) throw new Error("Expected a single unmodified option label");
  if (mode === "--check") {
    console.log("The dnd5e inventory label patch applies.");
  } else {
    const backup = bundle + ".pre-rebreya-inventory-labels";
    const temporary = bundle + ".rebreya-inventory-labels.tmp";
    await copyFile(bundle, backup, constants.COPYFILE_EXCL);
    await writeFile(temporary, source.replace(original, optimized), { flag: "wx" });
    await rename(temporary, bundle);
    console.log("Patched dnd5e inventory labels. Backup: " + backup);
  }
}
