import { MODULE_ID } from "../constants.js";

export const CURSE_EATER_ACTIVITY_ID = "rmCurseEaterView";

export function createCurseEaterActivity() {
  return {
    _id: CURSE_EATER_ACTIVITY_ID,
    name: "Пожиратель проклятий",
    type: "utility",
    img: "icons/svg/aura.svg",
    activation: { type: "special", value: null },
    consumption: { spellSlot: false, scaling: { allowed: false, max: "" }, targets: [] },
    effects: [],
    flags: { [MODULE_ID]: { curseEaterWindow: true } }
  };
}
