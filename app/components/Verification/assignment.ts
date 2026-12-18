import type { Option } from "~/components/InputSelect";

/** Select value meaning "nobody"; Radix selects cannot use an empty string. */
export const NONE = "__none__";

/**
 * Builds the options of the Backup Owner select, led by a way to clear it.
 *
 * @param groups the groups that can be chosen.
 * @param noneLabel the label of the option that clears the Backup Owner.
 * @returns the select options.
 */
export function buildBackupOptions(
  groups: { id: string; name: string }[],
  noneLabel: string
): Option[] {
  return [
    { type: "item", label: noneLabel, value: NONE },
    { type: "separator" },
    ...groups.map((group): Option => ({
      type: "item",
      label: group.name,
      value: group.id,
    })),
  ];
}

/**
 * Converts an owner select value into a `verifications.assign` body.
 *
 * @param value the chosen value, `NONE`, `user:<id>` or `group:<id>`.
 * @returns the request body; nulls clear the owner.
 */
export function ownerAssignBody(value: string): Record<string, unknown> {
  if (value === NONE) {
    return { ownerUserId: null, ownerGroupId: null };
  }

  const [kind, id] = value.split(":");
  return kind === "group"
    ? { ownerGroupId: id, ownerUserId: null }
    : { ownerUserId: id, ownerGroupId: null };
}

/**
 * Converts a Backup Owner select value into a `verifications.assign` body.
 *
 * @param value the chosen group id, or `NONE`.
 * @returns the request body; null clears the Backup Owner.
 */
export function backupAssignBody(value: string): Record<string, unknown> {
  return { backupGroupId: value === NONE ? null : value };
}
