import { createHash } from "crypto";
import { addMonths } from "date-fns";
import { Op } from "sequelize";
import { CollectionPermission, DocumentPermission } from "@shared/types";
import type { JSONValue, ProsemirrorData } from "@shared/types";
import { can } from "@server/policies";
import {
  Document,
  GroupMembership,
  GroupUser,
  User,
  VerificationPeriod,
} from "@server/models";
import type { DocumentVerification, Group } from "@server/models";
import { DefaultVerificationPeriodMonths } from "../shared/types";

const WritePermissions: string[] = [
  CollectionPermission.ReadWrite,
  CollectionPermission.Admin,
  DocumentPermission.ReadWrite,
];

/** Pure-ish rule helpers for document ownership and verification. */
export class VerificationRules {
  /**
   * Computes a hash of the title and content of a document. Comment marks are
   * left out, so adding, resolving or deleting an inline comment does not
   * change the hash. The document must be loaded from the database so that
   * JSONB key order is stable.
   *
   * @param document the document to hash.
   * @returns the SHA-256 hex digest of the title and content.
   */
  static contentHash(document: Document): string {
    return this.hashOf(document.title, document.content);
  }

  /**
   * Computes the hash of a title and content, as `contentHash` does for a
   * document. Content must come from the database so that JSONB key order is
   * stable.
   *
   * @param title the document title.
   * @param content the document content.
   * @returns the SHA-256 hex digest of the title and content.
   */
  static hashOf(title: string, content: ProsemirrorData | null): string {
    const normalized = content ? withoutComments(content) : content;

    return createHash("sha256")
      .update(JSON.stringify({ title, content: normalized }))
      .digest("hex");
  }

  /**
   * Whether a document can be owned and verified. Documents must be published,
   * not a template, not archived or deleted and in a non-personal collection.
   *
   * @param document the document to check, its collection is loaded if needed.
   * @returns true if the document is eligible.
   */
  static async isEligible(document: Document): Promise<boolean> {
    if (
      !document.publishedAt ||
      document.template ||
      document.archivedAt ||
      document.deletedAt ||
      !document.collectionId
    ) {
      return false;
    }

    const collection =
      document.collection ?? (await document.$get("collection"));
    if (!collection || collection.deletedAt || collection.archivedAt) {
      return false;
    }

    return !collection.isPersonal;
  }

  /**
   * The verification period in effect for a document, in months.
   *
   * @param verification the verification state of the document.
   * @param document the document.
   * @returns the document override, else the collection, else the workspace
   * period, else the default.
   */
  static async effectivePeriodMonths(
    verification: DocumentVerification,
    document: Document
  ): Promise<number> {
    if (verification.periodMonths) {
      return verification.periodMonths;
    }

    const periods = await VerificationPeriod.findAll({
      where: {
        teamId: document.teamId,
        collectionId: document.collectionId
          ? { [Op.or]: [document.collectionId, null] }
          : null,
      },
    });
    return this.periodMonthsFrom(verification, document, periods);
  }

  /**
   * The verification period in effect for a document, in months, computed from
   * periods that are already loaded.
   *
   * @param verification the verification state of the document.
   * @param document the document.
   * @param periods the workspace and collection periods of the team, at
   * least those of the document's collection and the workspace.
   * @returns the document override, else the collection, else the workspace
   * period, else the default.
   */
  static periodMonthsFrom(
    verification: DocumentVerification,
    document: Document,
    periods: VerificationPeriod[]
  ): number {
    if (verification.periodMonths) {
      return verification.periodMonths;
    }

    const collectionPeriod = periods.find(
      (p) => p.collectionId && p.collectionId === document.collectionId
    );
    const teamPeriod = periods.find((p) => !p.collectionId);

    return (
      collectionPeriod?.months ??
      teamPeriod?.months ??
      DefaultVerificationPeriodMonths
    );
  }

  /**
   * The date until which a verification is valid, computed from periods that
   * are already loaded.
   *
   * @param verification the verification state of the document.
   * @param document the document.
   * @param periods the periods, as for `periodMonthsFrom`.
   * @returns the expiry date, or null if the document was never verified.
   */
  static validUntilFrom(
    verification: DocumentVerification,
    document: Document,
    periods: VerificationPeriod[]
  ): Date | null {
    if (!verification.verifiedAt) {
      return null;
    }
    return addMonths(
      verification.verifiedAt,
      this.periodMonthsFrom(verification, document, periods)
    );
  }

  /**
   * The date until which a verification is valid.
   *
   * @param verification the verification state of the document.
   * @param document the document.
   * @returns the expiry date, or null if the document was never verified.
   */
  static async validUntil(
    verification: DocumentVerification,
    document: Document
  ): Promise<Date | null> {
    if (!verification.verifiedAt) {
      return null;
    }

    const months = await this.effectivePeriodMonths(verification, document);
    return addMonths(verification.verifiedAt, months);
  }

  /**
   * Whether a user is the owner, directly or as an active member of the owner
   * group.
   *
   * @param user the user to check.
   * @param verification the verification state of the document.
   * @returns true if the user is an owner.
   */
  static async isOwner(
    user: User,
    verification: DocumentVerification
  ): Promise<boolean> {
    if (verification.ownerUserId) {
      return verification.ownerUserId === user.id;
    }

    return this.isActiveMember(user, verification.ownerGroupId);
  }

  /**
   * Whether a user may verify the document, as an owner or an active member of
   * the backup group. An unowned document cannot be verified.
   *
   * @param user the user to check.
   * @param verification the verification state of the document.
   * @returns true if the user may verify.
   */
  static async canVerify(
    user: User,
    verification: DocumentVerification
  ): Promise<boolean> {
    if (!verification.isOwned) {
      return false;
    }

    if (await this.isOwner(user, verification)) {
      return true;
    }

    return this.isActiveMember(user, verification.backupGroupId);
  }

  /**
   * Whether a user or group can edit a document.
   *
   * @param subject the user or group to check.
   * @param document the document.
   * @returns true if the subject can edit the document.
   */
  static async canEdit(subject: User | Group, document: Document) {
    if (subject instanceof User) {
      const withMembership = await Document.findByPk(document.id, {
        userId: subject.id,
      });
      return !!withMembership && can(subject, "update", withMembership);
    }

    const collection =
      document.collection ?? (await document.$get("collection"));
    if (collection?.permission === CollectionPermission.ReadWrite) {
      return true;
    }

    const membership = await GroupMembership.findOne({
      where: {
        groupId: subject.id,
        permission: { [Op.in]: WritePermissions },
        [Op.or]: [
          { documentId: document.id },
          ...(document.collectionId
            ? [{ collectionId: document.collectionId }]
            : []),
        ],
      },
    });
    return !!membership;
  }

  private static async isActiveMember(
    user: User,
    groupId: string | null
  ): Promise<boolean> {
    if (!groupId || user.suspendedAt) {
      return false;
    }

    const membership = await GroupUser.findOne({
      where: { groupId, userId: user.id },
    });
    return !!membership;
  }
}

const CommentMark = "comment";

/**
 * Removes comment marks from a node and its descendants, both text marks and
 * the marks stored in `attrs.marks` on nodes such as images. Adjacent text
 * nodes that end up with the same marks are joined, as the editor would.
 *
 * @param node the node in JSON form.
 * @returns a copy of the node without comment marks.
 */
function withoutComments<T extends ProsemirrorData>(node: T): T {
  const result: T = { ...node };

  if (node.marks) {
    const marks = node.marks.filter((mark) => mark.type !== CommentMark);
    if (marks.length) {
      result.marks = marks;
    } else {
      delete result.marks;
    }
  }

  if (node.attrs && Array.isArray(node.attrs.marks)) {
    const attrs = { ...node.attrs };
    const marks = node.attrs.marks.filter((mark) => !isCommentMark(mark));
    if (marks.length) {
      attrs.marks = marks;
    } else {
      delete attrs.marks;
    }
    result.attrs = attrs;
  }

  if (node.content) {
    result.content = joinText(node.content.map(withoutComments));
  }

  return result;
}

function isCommentMark(mark: JSONValue): boolean {
  return (
    typeof mark === "object" &&
    mark !== null &&
    !Array.isArray(mark) &&
    mark.type === CommentMark
  );
}

function joinText(nodes: ProsemirrorData[]): ProsemirrorData[] {
  const joined: ProsemirrorData[] = [];

  for (const node of nodes) {
    const previous = joined[joined.length - 1];
    if (
      previous?.type === "text" &&
      node.type === "text" &&
      JSON.stringify(previous.marks ?? []) === JSON.stringify(node.marks ?? [])
    ) {
      joined[joined.length - 1] = {
        ...previous,
        text: `${previous.text ?? ""}${node.text ?? ""}`,
      };
    } else {
      joined.push(node);
    }
  }

  return joined;
}
