import { resolve } from "node:path";
import { readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";

const fullReads = { gear: [1, 1, 1], actions: [1, 1], feats: [1, 2], races: [1, 1, 1, 1], classes: [1, 1, 1, 1, 1, 1] };
const iconFolders = {
  materials: ["Materials"], gear: ["Goods", "weapons"], "magic-items": ["Magic Items"],
  actions: ["Actions", "GlossaryActions"], feats: ["Feats"], states: ["States"],
  backgrounds: ["Backgrounds"], races: ["Races"], transport: ["Transport"],
  classes: ["Classes/Fighter", "Classes/Barbarian", "Classes/Paladin", "Classes/Rogue", "Classes/Sorcerer",
    "Fighter", "Barbarian", "Rogue", "Feats"],
  downtime: ["Downtime"]
};
const roundTripMs = 10;
const indexSizes = {
  gear: 806, "magic-items": 672, alchemy: 230, "class-features": 684,
  "race-features": 387, transport: 62
};

export async function setup(session) {
  const load = (file) => import(pathToFileURL(resolve(session.modulePath, file)).href);
  const [{ syncChangedCompendia }, { COMPENDIUM_SYNC_GROUPS: groups }, {
    buildNamedIconLookup, clearNamedIconCache
  }] = await Promise.all([
    load("scripts/data/compendium-startup-sync.js"),
    load("scripts/data/compendium-sync-groups.js"),
    load("scripts/data/compendium-utils.js")
  ]);
  session.register("probe-compendium-startup", "probe-compendium-startup", async () => {
    const revisions = Object.fromEntries(groups.map(({ id }) => [id, `revision:${id}`]));
    const packs = new Map(groups.flatMap(({ packs }) => packs.map((id) => [
      id,
      Array.from({ length: indexSizes[id.slice("world.rebreya-".length)] ?? 100 }, (_, index) => ({
        _id: `${id}-${index}`, _stats: { modifiedTime: 100 }, name: `Документ ${index}`, type: "equipment"
      }))
    ])));
    let checkpoint = {};

    async function measure({ legacy = false, force = false } = {}) {
      const counts = { publishers: 0, packReads: 0, indexReads: 0, iconBrowses: 0, ownedChecks: 0, checkpointWrites: 0 };
      const indexed = new Set();
      const start = performance.now();
      const root = "modules/rebreya-main/templates/icons";
      const previousPicker = globalThis.FilePicker;
      clearNamedIconCache();
      globalThis.FilePicker = class {
        static async browse(source, dir) {
          counts.iconBrowses++;
          await setTimeout(roundTripMs);
          if (source !== "data") throw new Error("The modeled public directory is absent");
          const files = await readdir(resolve(session.modulePath, dir.slice("modules/rebreya-main/".length)), {
            withFileTypes: true
          });
          return {
            files: files.filter((file) => file.isFile()).map(({ name }) => `${dir}/${name}`),
            dirs: files.filter((file) => file.isDirectory()).map(({ name }) => `${dir}/${name}`)
          };
        }
      };
      async function publish(id) {
        counts.publishers++;
        const folders = iconFolders[id];
        if (folders) await buildNamedIconLookup([...folders.map((folder) => `${root}/${folder}`), root]);
        for (const reads of fullReads[id] ?? [1]) {
          counts.packReads += reads;
          await setTimeout(roundTripMs);
        }
      }
      try {
        if (legacy) {
          for (const { id } of groups) await publish(id);
        } else {
          await syncChangedCompendia({
            groups, previous: checkpoint, force, isActive: () => true, sync: publish,
            sourceRevision: async (id) => revisions[id],
            getIndex: async (id) => {
              if (!indexed.has(id)) {
                indexed.add(id);
                counts.indexReads++;
                await setTimeout(roundTripMs);
              }
              return packs.get(id);
            },
            save: async (state) => {
              checkpoint = state;
              counts.checkpointWrites++;
              await setTimeout(roundTripMs);
            }
          });
        }
        // The owned-item pass reads the published pack even on an unchanged login.
        counts.packReads++;
        counts.ownedChecks++;
        await setTimeout(roundTripMs);
        return { ...counts, ms: Math.round(performance.now() - start) };
      }
      finally {
        globalThis.FilePicker = previousPicker;
      }
    }

    const before = await measure({ legacy: true });
    const cold = await measure();
    const warm = await measure();
    revisions.gear = "edited-gear";
    const gearChange = await measure();
    const manual = await measure({ force: true });
    session.last = { roundTripMs, before, cold, warm, gearChange, manual };
    session.runtime.trace("startup.compendia", session.last);
    console.log(JSON.stringify(session.last));
  });
}
