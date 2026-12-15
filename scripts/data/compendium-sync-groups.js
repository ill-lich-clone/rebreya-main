// Groups are ordered by the pack references their publishers need.
export const COMPENDIUM_SYNC_GROUPS = [
  { id: "materials", catalogs: ["materials"], icons: true },
  { id: "gear", catalogs: ["gear"], assets: ["data/craft-tool-ranks.json"], icons: true },
  { id: "alchemy", catalogs: ["alchemyProducts"] },
  { id: "spells", assets: ["data/rebreya-spells-v01.json"] },
  { id: "magic-items", dependsOn: ["gear", "spells"], icons: true },
  { id: "actions", assets: ["Глоссарий.txt"], icons: true },
  { id: "glossary", assets: ["data/glossary-terms.json"] },
  {
    id: "feats", dependsOn: ["actions", "glossary"], icons: true,
    assets: [
      "cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-bundle.json",
      "cherty-v09-foundry-2014-import-pack/cherty-v09-foundry-2014-items.json"
    ],
    liveAsset: "data/feats-world-overrides.json"
  },
  { id: "states", dependsOn: ["feats"], assets: ["data/states-teyvankal-v02.json"], icons: true },
  { id: "backgrounds", dependsOn: ["feats"], assets: ["data/backgrounds-v012.json"], icons: true },
  {
    id: "races", packs: ["race-features", "races"], dependsOn: ["feats"],
    assets: ["data/races-teyvankal-v01.json"], icons: true
  },
  { id: "transport", assets: ["data/rebreya-transport-v01.json"], icons: true },
  { id: "craftsman-construct", packs: ["craftsman-constructs"] },
  {
    id: "classes", packs: ["class-features", "subclasses", "classes"],
    dependsOn: ["spells", "feats"],
    assets: [
      "data/barbarian-rework-v012.json", "data/fighter-rework-v028.json",
      "data/paladin-rework-v01.json", "data/rogue-rework-v00.json",
      "data/sorcerer-rework-v011.json", "data/craftsman-v01.json"
    ],
    icons: true
  },
  { id: "downtime", assets: ["data/downtime-activities-teyvankal-v01.json"], icons: true }
].map((group) => ({
  ...group,
  packs: (group.packs ?? [group.id]).map((name) => `world.rebreya-${name}`)
}));
