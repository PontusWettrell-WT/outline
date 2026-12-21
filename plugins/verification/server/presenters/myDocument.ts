import type { DocumentVerification, User } from "@server/models";
import { attentionFor } from "../../shared/attention";
import type { MyDocumentItem, MyDocumentOwnership } from "../../shared/types";
import { VerificationRules } from "../VerificationRules";
import { findUserRef } from "./verification";

/**
 * Presents a document the user is responsible for, with how the user relates
 * to it and whether it needs attention.
 *
 * @param verification the verification state, with its document and the
 * document's collection loaded.
 * @param user the user the document is listed for.
 * @param groupNames the names of the groups the user is a member of, by group
 * id. A group the user is not in never counts as a relationship.
 * @param now the current time, used to decide what is expiring soon.
 * @returns the document item.
 */
export async function presentMyDocument(
  verification: DocumentVerification,
  user: User,
  groupNames: Map<string, string>,
  now: Date
): Promise<MyDocumentItem> {
  const document = verification.document;
  const [validUntil, outdatedBy] = await Promise.all([
    VerificationRules.validUntil(verification, document),
    findUserRef(verification.outdatedById),
  ]);

  return {
    documentId: document.id,
    title: document.title,
    url: document.url,
    collectionName: document.collection?.name ?? "",
    status: verification.status,
    ownership: ownershipFor(verification, user, groupNames),
    verifiedAt: verification.verifiedAt?.toISOString() ?? null,
    validUntil: validUntil?.toISOString() ?? null,
    outdatedAt: verification.outdatedAt?.toISOString() ?? null,
    outdatedReason: verification.outdatedReasonKind
      ? {
          kind: verification.outdatedReasonKind,
          text: verification.outdatedReasonText ?? null,
          by: outdatedBy,
        }
      : null,
    attention: attentionFor(verification.status, validUntil, now),
  };
}

/**
 * Finds the strongest relationship of the user to the document: owner, then
 * member of the owner group, then member of the backup group.
 */
function ownershipFor(
  verification: DocumentVerification,
  user: User,
  groupNames: Map<string, string>
): MyDocumentOwnership {
  if (verification.ownerUserId === user.id) {
    return { kind: "user" };
  }
  const ownerGroupName = verification.ownerGroupId
    ? groupNames.get(verification.ownerGroupId)
    : undefined;
  if (ownerGroupName !== undefined) {
    return { kind: "group", name: ownerGroupName };
  }
  return {
    kind: "backup",
    name:
      (verification.backupGroupId
        ? groupNames.get(verification.backupGroupId)
        : undefined) ?? "",
  };
}
