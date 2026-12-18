import { VerificationStatus } from "../../../plugins/verification/shared/types";
import type {
  VerificationInfo,
  VerificationOwnerRef,
  VerificationPersonRef,
} from "../../../plugins/verification/shared/types";
import type { Option } from "~/components/InputSelect";

/** Select value meaning "nobody"; Radix selects cannot use an empty string. */
export const NONE = "__none__";

/** Select value meaning "claim for myself". */
export const SELF = "__self__";

/** Something that can be picked in a select, a user or a group. */
export interface Named {
  id: string;
  name: string;
}

/** The labels of the owner select. */
export interface OwnerOptionLabels {
  /** The option that removes the owner. */
  none: string;
  /** The heading above people. */
  people: string;
  /** The heading above groups. */
  groups: string;
}

/**
 * Builds the options of the owner select: a way to clear it, then people and
 * groups. The current owner is always offered, even if it was not loaded.
 *
 * @param people the people that can be chosen.
 * @param groups the groups that can be chosen.
 * @param owner the current owner, if any.
 * @param labels the labels to use.
 * @returns the select options.
 */
export function buildOwnerOptions(
  people: Named[],
  groups: Named[],
  owner: VerificationOwnerRef | null,
  labels: OwnerOptionLabels
): Option[] {
  const withOwner = (items: Named[], type: VerificationOwnerRef["type"]) =>
    owner?.type === type ? withCurrent(items, owner) : items;

  return [
    { type: "item", label: labels.none, value: NONE },
    { type: "separator" },
    { type: "heading", label: labels.people },
    ...withOwner(people, "user").map((user): Option => ({
      type: "item",
      label: user.name,
      value: `user:${user.id}`,
    })),
    { type: "heading", label: labels.groups },
    ...withOwner(groups, "group").map((group): Option => ({
      type: "item",
      label: group.name,
      value: `group:${group.id}`,
    })),
  ];
}

/**
 * Builds the options of the Backup Owner select, led by a way to clear it.
 * The current Backup Owner is always offered, even if it was not loaded.
 *
 * @param groups the groups that can be chosen.
 * @param noneLabel the label of the option that clears the Backup Owner.
 * @param current the current Backup Owner, if any.
 * @returns the select options.
 */
export function buildBackupOptions(
  groups: Named[],
  noneLabel: string,
  current: VerificationPersonRef | null = null
): Option[] {
  return [
    { type: "item", label: noneLabel, value: NONE },
    { type: "separator" },
    ...withCurrent(groups, current).map((group): Option => ({
      type: "item",
      label: group.name,
      value: group.id,
    })),
  ];
}

/**
 * Builds the options of the claim select: yourself, then the groups you
 * belong to.
 *
 * @param groups the groups the current user belongs to.
 * @param selfLabel the label of the option that claims for yourself.
 * @returns the select options.
 */
export function buildClaimOptions(
  groups: Named[],
  selfLabel: string
): Option[] {
  return [
    { type: "item", label: selfLabel, value: SELF },
    ...groups.map((group): Option => ({
      type: "item",
      label: group.name,
      value: group.id,
    })),
  ];
}

/**
 * Converts a claim select value into a `verifications.claim` body.
 *
 * @param value `SELF` or the id of a group.
 * @returns the request body.
 */
export function claimBody(value: string): Record<string, unknown> {
  return value === SELF ? {} : { groupId: value };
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

/**
 * Whether to show when the verification runs out. A document that was edited
 * after it was verified is Unverified but its verification still expires.
 *
 * @param info the verification status and expiry.
 * @returns true for a Verified or previously verified Unverified document.
 */
export function showsValidUntil(
  info: Pick<VerificationInfo, "status" | "validUntil">
): boolean {
  return (
    !!info.validUntil &&
    (info.status === VerificationStatus.Verified ||
      info.status === VerificationStatus.Unverified)
  );
}

function withCurrent(items: Named[], current: Named | null): Named[] {
  if (!current || items.some((item) => item.id === current.id)) {
    return items;
  }

  return [current, ...items];
}
