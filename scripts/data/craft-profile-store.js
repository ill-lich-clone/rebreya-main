import { mergeCraftProfiles, normalizeCraftProfile, resolveCraftProfileBonuses } from "./craft-profiles.js?v=1.6.30";
export const CRAFT_PROFILE_SETTING = "craftProfiles";

const CATALOG_URL = new URL("../../data/craft-profiles.json?v=1.6.30", import.meta.url);

export class CraftProfileStore {
  constructor(repository) {
    this.repository = repository;
  }

  async seeds() {
    this.seedPromise ??= fetch(CATALOG_URL).then((result) => {
      if (!result.ok) throw new Error("Не удалось загрузить начальные правила крафта.");
      return result.json();
    }).catch((error) => {
      this.seedPromise = null;
      throw error;
    });
    return this.seedPromise;
  }

  async snapshot() {
    const seeds = await this.seeds();
    const world = this.repository.readObject(CRAFT_PROFILE_SETTING);
    const profiles = mergeCraftProfiles(seeds, world).map((profile) => ({
      ...profile, bonuses: resolveCraftProfileBonuses(profile, seeds.bonuses)
    }));
    return { profiles, access: world.access ?? {} };
  }

  async mutate(action, intent) {
    const seeds = action === "access" ? null : await this.seeds();
    return this.repository.mutateObject(CRAFT_PROFILE_SETTING, (state) => {
      if (action === "access") {
        state.access ??= {};
        const key = intent.groupId + ":" + intent.actorId;
        state.access[key] ??= {};
        if (intent.revoke) delete state.access[key][intent.workshopId];
        else state.access[key][intent.workshopId] = {
          id: intent.workshopId, label: intent.label, type: intent.type,
          rank: intent.rank, blueprints: intent.blueprints
        };
        return state.access[key];
      }
      state.rules ??= {};
      const id = action === "save" ? intent.profile.id : intent.profileId;
      const saved = state.rules[id] ?? seeds.profiles.find((row) => row.id === id);
      if ((saved?.revision ?? 0) !== intent.expectedRevision) {
        throw new Error("Правило изменилось. Откройте свежую версию перед сохранением.");
      }
      const revision = intent.expectedRevision + 1;
      const updated = action === "archive" ? {id, revision, archived:true}
        : normalizeCraftProfile({ ...intent.profile, revision });
      state.rules[id] = updated;
      return updated;
    });
  }
}
