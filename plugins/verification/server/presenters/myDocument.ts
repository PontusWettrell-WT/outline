import type {
  DocumentVerification,
  User,
  VerificationPeriod,
} from "@server/models";
import { attentionFor } from "../../shared/attention";
import type { MyDocumentItem, MyDocumentOwnership } from "../../shared/types";
import { VerificationRules } from "../VerificationRules";

/** Data loaded once for all documents, so presenting does not query. */
export interface MyDocumentLookups {
  /** The workspace and collection periods of the team. */
  periods: VerificationPeriod[];

  /** The names of the groups the user is a member of, by group id. */
  groupNames: Map<string, string>;

  /** The users who flagged documents outdated, by user id. */
  outdatedBy: Map<string, User>;
}

/**
 * Presents a document the user is responsible for, with how the user relates
 * to it and whether it needs attention.
 *
 * @param verification the verification state, with its document and the
 * document's collection loaded.
 * @param user the user the document is listed for.
 * @param lookups the periods, groups and users loaded for all documents. A
 * group missing from `groupNames` never counts as a relationship.
 * @param now the current time, used to decide what is expiring soon.
 * @returns the document item.
 */
export function presentMyDocument(
  verification: DocumentVerification,
  user: User,
  lookups: MyDocumentLookups,
  now: Date
): MyDocumentItem {
  const document = verification.document;
  const validUntil = VerificationRules.validUntilFrom(
    verification,
    document,
    lookups.periods
  );
  const outdatedBy = verification.outdatedById
    ? lookups.outdatedBy.get(verification.outdatedById)
    : undefined;

  return {
    documentId: document.id,
    title: document.title,
    url: document.url,
    collectionName: document.collection?.name ?? "",
    status: verification.status,
    ownership: ownershipFor(verification, user, lookups.groupNames),
    verifiedAt: verification.verifiedAt?.toISOString() ?? null,
    validUntil: validUntil?.toISOString() ?? null,
    outdatedAt: verification.outdatedAt?.toISOString() ?? null,
    outdatedReason: verification.outdatedReasonKind
      ? {
          kind: verification.outdatedReasonKind,
          text: verification.outdatedReasonText ?? null,
          by: outdatedBy ? { id: outdatedBy.id, name: outdatedBy.name } : null,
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
