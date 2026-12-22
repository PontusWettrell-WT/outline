import type {
  DocumentVerification,
  User,
  VerificationPeriod,
} from "@server/models";
import { attentionFor } from "../../shared/attention";
import type { MyDocumentItem, MyDocumentOwnership } from "../../shared/types";
import { reasonTextFor } from "./verification";
import { VerificationRules } from "../VerificationRules";

/** Data loaded once for all documents, so presenting does not query. */
export interface MyDocumentLookups {
  /** The workspace and collection periods of the team. */
  periods: VerificationPeriod[];

  /** The ids of the groups the user is a member of. */
  groupIds: Set<string>;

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
 * group the user is not a member of never counts as a relationship.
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
    ownership: ownershipFor(verification, user, lookups),
    verifiedAt: verification.verifiedAt?.toISOString() ?? null,
    validUntil: validUntil?.toISOString() ?? null,
    outdatedAt: verification.outdatedAt?.toISOString() ?? null,
    outdatedReason: verification.outdatedReasonKind
      ? {
          kind: verification.outdatedReasonKind,
          text: reasonTextFor(verification, user.isGuest),
          by: outdatedBy ? { id: outdatedBy.id, name: outdatedBy.name } : null,
        }
      : null,
    attention: attentionFor(verification.status, validUntil, now),
  };
}

/**
 * Finds the strongest relationship of the user to the document: owner, then
 * member of the owner group, then member of the backup group. The
 * relationship is decided by ids, the group name is only looked up after.
 */
function ownershipFor(
  verification: DocumentVerification,
  user: User,
  lookups: MyDocumentLookups
): MyDocumentOwnership {
  if (verification.ownerUserId === user.id) {
    return { kind: "user" };
  }
  const { ownerGroupId, backupGroupId } = verification;
  if (ownerGroupId && lookups.groupIds.has(ownerGroupId)) {
    return { kind: "group", name: lookups.groupNames.get(ownerGroupId) ?? "" };
  }
  return {
    kind: "backup",
    name: backupGroupId ? (lookups.groupNames.get(backupGroupId) ?? "") : "",
  };
}
