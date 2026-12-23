import { Group, User } from "@server/models";
import type { Document, DocumentVerification } from "@server/models";
import { can } from "@server/policies";
import { OutdatedReasonKind } from "../../shared/types";
import type {
  VerificationAbilities,
  VerificationInfo,
  VerificationOwnerRef,
  VerificationPersonRef,
} from "../../shared/types";
import { countOpenChangeRequests } from "../queries";
import { VerificationRules } from "../VerificationRules";

const NoAbilities: VerificationAbilities = {
  verify: false,
  flag: false,
  assign: false,
  claim: false,
  setPeriod: false,
  proposeChange: false,
};

/**
 * Presents the verification state of a document for a user, including the
 * actions that user can take.
 *
 * @param verification the verification state of the document.
 * @param document the document, loaded with the user's memberships.
 * @param user the user viewing the document.
 * @returns the verification info.
 */
export async function presentVerification(
  verification: DocumentVerification,
  document: Document,
  user: User
): Promise<VerificationInfo> {
  const eligible = await VerificationRules.isEligible(document);
  const [
    ownerUser,
    ownerGroup,
    backupGroup,
    verifiedBy,
    outdatedBy,
    periodMonths,
    validUntil,
    openChangeRequests,
  ] = await Promise.all([
    findUserRef(verification.ownerUserId),
    findGroupRef(verification.ownerGroupId),
    findGroupRef(verification.backupGroupId),
    findUserRef(verification.verifiedById),
    findUserRef(verification.outdatedById),
    VerificationRules.effectivePeriodMonths(verification, document),
    VerificationRules.validUntil(verification, document),
    eligible
      ? countOpenChangeRequests([document.id], {
          includeService: !user.isGuest,
        })
      : new Map<string, number>(),
  ]);

  let owner: VerificationOwnerRef | null = null;
  if (ownerUser) {
    owner = { type: "user", ...ownerUser };
  } else if (ownerGroup) {
    owner = { type: "group", ...ownerGroup };
  }

  return {
    documentId: document.id,
    eligible,
    status: verification.status,
    owner,
    backupOwner: backupGroup,
    verifiedAt: verification.verifiedAt?.toISOString() ?? null,
    verifiedBy,
    validUntil: validUntil?.toISOString() ?? null,
    outdatedAt: verification.outdatedAt?.toISOString() ?? null,
    outdatedReason: verification.outdatedReasonKind
      ? {
          kind: verification.outdatedReasonKind,
          text: reasonTextFor(verification, user.isGuest),
          by: outdatedBy,
        }
      : null,
    periodMonths,
    periodOverrideMonths: verification.periodMonths ?? null,
    abilities: eligible
      ? await presentAbilities(verification, document, user)
      : NoAbilities,
    openChangeRequestCount: openChangeRequests.get(document.id) ?? 0,
  };
}

/**
 * The reason text to show. The text of a Drift reason quotes Slack, so it is
 * only shown to team members, never to guests.
 *
 * @param verification the verification state of the document.
 * @param hideDrift true when the viewer is a guest.
 * @returns the reason text, or null when there is none or it is hidden.
 */
export function reasonTextFor(
  verification: DocumentVerification,
  hideDrift: boolean
): string | null {
  if (
    hideDrift &&
    verification.outdatedReasonKind === OutdatedReasonKind.Drift
  ) {
    return null;
  }
  return verification.outdatedReasonText ?? null;
}

async function presentAbilities(
  verification: DocumentVerification,
  document: Document,
  user: User
): Promise<VerificationAbilities> {
  const assign = !!can(user, "verificationAssign", document);
  return {
    verify: await VerificationRules.canVerify(user, verification),
    flag: !!can(user, "verificationFlag", document),
    assign,
    claim: !verification.isOwned && !!can(user, "verificationClaim", document),
    setPeriod: assign,
    proposeChange: !!can(user, "changeRequestCreate", document),
  };
}

/**
 * Finds a reference to a user, including deleted users.
 *
 * @param id the user id, if any.
 * @returns the user reference, or null when there is no such user.
 */
export async function findUserRef(
  id: string | null | undefined
): Promise<VerificationPersonRef | null> {
  if (!id) {
    return null;
  }
  const user = await User.findByPk(id, { paranoid: false });
  return user ? { id: user.id, name: user.name } : null;
}

async function findGroupRef(
  id: string | null | undefined
): Promise<VerificationPersonRef | null> {
  if (!id) {
    return null;
  }
  const group = await Group.findByPk(id, { paranoid: false });
  return group ? { id: group.id, name: group.name } : null;
}
