import { EXCLUSIVE_MUTATION_SCHEDULING } from "./socket-command-scheduling.js?v=1.5.3";
import { normalizeCraftProfile } from "../data/craft-profiles.js?v=1.6.30";

const id = (value) => typeof value === "string" && /^[\p{L}\p{N}_:-]{1,128}$/u.test(value)
  && !["constructor", "prototype", "__proto__"].includes(value);
const own = (value, keys) => value && typeof value === "object"
  && !Array.isArray(value) && Object.keys(value).every((key) => keys.includes(key));
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const scope = (value) => id(value.groupId) && id(value.actorId);
const selection = ["groupId", "actorId", "profileId", "sourceId", "sourceType", "quantity", "toolItemId",
  "workshopId", "materialId", "destinationId", "hoursPerDay"];

export function validCraftOrderSelection(value) {
  return own(value, selection) && scope(value) && id(value.profileId) && id(value.sourceId)
    && ["gear", "magicItem", "repair", "reference"].includes(value.sourceType)
    && integer(value.quantity, 1, 1000)
    && ["toolItemId", "workshopId", "materialId", "destinationId"]
      .every((key) => !value[key] || id(value[key]))
    && (value.hoursPerDay == null || integer(value.hoursPerDay, 8, 16));
}

function validateSave(value) {
  if (!own(value, ["profile", "expectedRevision"]) || !integer(value.expectedRevision, 0, 1e9)) return false;
  try { normalizeCraftProfile(value.profile); return true; }
  catch { return false; }
}

const rules = {
  save: validateSave,
  archive: (value) => own(value, ["profileId", "expectedRevision"]) && id(value.profileId) && integer(value.expectedRevision, 1, 1e9),
  access: (value) => own(value, ["groupId", "actorId", "workshopId", "label", "type", "rank", "blueprints", "revoke"])
    && scope(value) && id(value.workshopId) && integer(value.rank, 0, 9)
    && typeof value.label === "string" && value.label.length <= 100
    && typeof value.type === "string" && value.type.length <= 100
    && Array.isArray(value.blueprints) && value.blueprints.length <= 100 && value.blueprints.every(id)
    && typeof value.revoke === "boolean"
};
const lifecycle = (value) => own(value, ["groupId", "actorId", "projectId"])
  && scope(value) && id(value.projectId);

export function registerCraftingCommands(gateway, service) {
  for (const [action, validate] of Object.entries(rules)) {
    gateway.registerCommand("craft.rules." + action, {
      validate, authorize: (_intent, {sender}) => sender?.isGM === true,
      scheduling: EXCLUSIVE_MUTATION_SCHEDULING,
      execute: (intent, execution) => service.mutateRules(action, intent, execution)
    });
  }
  for (const action of ["queue", "pause", "resume", "cancel"]) {
    gateway.registerCommand("craft.order." + action, {
      validate: action === "queue" ? (value) => {
        if (!own(value, [...selection, "signature"]) || !id(value.signature)) return false;
        const {signature, ...draft} = value;
        return validCraftOrderSelection(draft);
      } : lifecycle,
      authorize: (intent, {sender}) => service.authorizeOrder(intent, sender),
      scheduling: EXCLUSIVE_MUTATION_SCHEDULING,
      execute: (intent, execution) => service.mutateOrder(action, intent, execution)
    });
  }
}
