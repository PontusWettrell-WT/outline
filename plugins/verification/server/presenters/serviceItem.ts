import { GroupUser, User } from "@server/models";
import type { Document, DocumentVerification } from "@server/models";
import env from "@server/env";
import type {
  VerificationServiceItem,
  VerificationServiceOwner,
} from "../../shared/types";
import { findUserRef, reasonTextFor } from "./verification";
import { VerificationRules } from "../VerificationRules";

/**
 * Presents a document and its verification state for outline-kms.
 *
 * @param verification the verification state of the document.
 * @param document the document, with its collection loaded.
 * @returns the service item, with the people to notify as owners.
 */
export async function presentServiceItem(
  verification: DocumentVerification,
  document: Document
): Promise<VerificationServiceItem> {
  const [validUntil, owners, collection, outdatedBy, ownerUser] =
    await Promise.all([
      VerificationRules.validUntil(verification, document),
      findOwners(verification),
      document.collection ?? document.$get("collection"),
      findUserRef(verification.outdatedById),
      verification.ownerUserId
        ? User.findByPk(verification.ownerUserId, { paranoid: false })
        : null,
    ]);

  return {
    documentId: document.id,
    title: document.title,
    url: `${env.URL}${document.url}`,
    collectionName: collection?.name ?? "",
    status: verification.status,
    validUntil: validUntil?.toISOString() ?? null,
    outdatedAt: verification.outdatedAt?.toISOString() ?? null,
    outdatedReason: verification.outdatedReasonKind
      ? {
          kind: verification.outdatedReasonKind,
          // A guest owner never receives the Slack text in the email.
          text: reasonTextFor(verification, !!ownerUser?.isGuest),
          by: outdatedBy,
        }
      : null,
    unownedAt: verification.unownedAt?.toISOString() ?? null,
    owners,
  };
}

/**
 * Finds the people to notify for the owner of a document: the owner, or the
 * active members of the owning group. Suspended users and users without an
 * email are left out. The list is empty for an unowned document.
 *
 * @param verification the verification state of the document.
 * @returns the owners, ordered by name.
 */
export async function findOwners(
  verification: DocumentVerification
): Promise<VerificationServiceOwner[]> {
  let userIds: string[] = [];

  if (verification.ownerUserId) {
    userIds = [verification.ownerUserId];
  } else if (verification.ownerGroupId) {
    const memberships = await GroupUser.findAll({
      where: { groupId: verification.ownerGroupId },
    });
    userIds = memberships.map((m) => m.userId);
  }
  if (!userIds.length) {
    return [];
  }

  // Suspended and deleted users are not notified.
  const users = await User.findAll({
    where: { id: userIds, suspendedAt: null },
    order: [["name", "ASC"]],
  });
  return users.flatMap((u) =>
    u.email ? [{ name: u.name, email: u.email }] : []
  );
}
