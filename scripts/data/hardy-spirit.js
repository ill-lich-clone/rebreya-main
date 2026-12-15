import { MODULE_ID } from "../constants.js";

export const HARDY_SPIRIT_ACTIVITY_ID = "67f38e58a4380c5f";

export function isHardySpirit(item) {
  return item?.type === "feat" && item.system?.identifier === "krepkiy-duh";
}

export function buildHardySpiritPatch(item) {
  if (!isHardySpirit(item)) return null;
  const source = item.toObject?.() ?? item;
  const { uses, activities } = source.system;
  const activity = activities?.[HARDY_SPIRIT_ACTIVITY_ID];
  const flags = activity?.flags?.[MODULE_ID];
  if (activity?.type !== "utility" || flags?.automation !== true || flags.hardySpirit === true) return null;

  return {
    _id: source._id,
    system: {
      uses: {
        ...uses,
        spent: Math.max(Number(uses?.spent) || 0, Number(activity.uses?.spent) || 0),
        max: uses?.max || activity.uses?.max || "1",
        recovery: [{ period: "lr", type: "recoverAll", formula: "" }]
      },
      activities: {
        ...activities,
        [HARDY_SPIRIT_ACTIVITY_ID]: {
          ...activity,
          consumption: { ...activity.consumption, targets: [{ type: "itemUses", target: "", value: "1" }] },
          description: { ...activity.description, chatFlavor: "Восстанавливает число к4, равное модификатору Телосложения, минимум 1к4." },
          flags: { ...activity.flags, [MODULE_ID]: { ...flags, hardySpirit: true } },
          uses: { spent: 0, max: "", recovery: [] }
        }
      }
    }
  };
}
