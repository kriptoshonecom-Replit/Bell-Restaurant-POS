import type { PosMenuModifierGroup, PosModifierSelection } from "@workspace/db";
import { Refusal } from "./auth";

/** Validates the chosen options; optionally fills unanswered required groups with their defaults. */
export function chooseModifiers(groups: PosMenuModifierGroup[], ids: string[], useDefaults: boolean): PosModifierSelection[] {
  const wanted = new Set(ids);
  if (wanted.size !== ids.length) throw new Refusal("Modifier choices cannot be repeated.", 400);
  let matched = 0;
  const selections = groups.flatMap((group) => {
    let chosen = group.options.filter((option) => wanted.has(option.id));
    matched += chosen.length;
    if (group.required && chosen.length === 0) {
      if (!useDefaults) throw new Refusal(`Choose an option for ${group.name}`, 400);
      chosen = [group.options.find((option) => option.id === group.defaultOptionId) ?? group.options[0]];
    }
    if (group.selectionMode === "single" && chosen.length > 1) throw new Refusal(`Choose only one option for ${group.name}`, 400);
    return chosen.map((option) => ({ groupId: group.id, groupName: group.name, optionId: option.id, optionName: option.name, priceCents: option.priceCents }));
  });
  if (matched !== wanted.size) throw new Refusal("One or more modifier choices are invalid.", 400);
  return selections;
}

export const priceOf = (selections: PosModifierSelection[]) => selections.reduce((sum, selection) => sum + selection.priceCents, 0);
