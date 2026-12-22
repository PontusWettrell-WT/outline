import { Op } from "sequelize";
import type { Transaction } from "sequelize";
import { AuthorizationError, ValidationError } from "@server/errors";
import {
  Document,
  DocumentVerification,
  Event,
  Group,
  GroupUser,
  User,
  VerificationPeriod,
} from "@server/models";
import { sequelize } from "@server/storage/database";
import type { Context, AuthenticationType } from "@server/types";
import {
  DefaultVerificationPeriodMonths,
  OutdatedReasonKind,
  VerificationStatus,
} from "../shared/types";
import { VerificationRules } from "./VerificationRules";

/** Who is making a verification change, and the transaction to make it in. */
export interface VerificationActor {
  /** The user making the change, or null when the system makes it. */
  actorId: string | null;
  /** The workspace the change happens in. */
  teamId: string;
  /** The IP address of the request, if any. */
  ip?: string | null;
  /** How the actor authenticated, if through a request. */
  authType?: AuthenticationType | null;
  /** The transaction to write in. */
  transaction: Transaction;
}

/** The owners to change, undefined keeps a field and null clears it. */
export interface VerificationOwnerChanges {
  ownerUserId?: string | null;
  ownerGroupId?: string | null;
  backupGroupId?: string | null;
}

/** A stored period override, and the period in effect at that level. */
export interface VerificationPeriodSetting {
  months: number | null;
  effective: number;
}

type VerificationEventName =
  | "documents.verify"
  | "documents.unverify"
  | "documents.outdate"
  | "documents.flag"
  | "documents.owner_change";

/** State transitions for document ownership and verification. */
export class VerificationService {
  /**
   * Builds actor information from an authenticated API request.
   *
   * @param ctx the API context, which must have a transaction.
   * @returns the actor information.
   */
  static actorFromContext(ctx: Context): VerificationActor {
    const { user, type } = ctx.auth;
    return {
      actorId: user.id,
      teamId: user.teamId,
      ip: ctx.request.ip,
      authType: type ?? null,
      transaction: ctx.transaction,
    };
  }

  /**
   * Locks the document row and finds or builds its verification state, so
   * that concurrent writes to the same document run one after the other.
   *
   * @param document the document to lock.
   * @param transaction the transaction to hold the lock in.
   * @returns the verification state, unsaved when the document has none yet.
   */
  static async lockForDocument(
    document: Document,
    transaction: Transaction
  ): Promise<DocumentVerification> {
    await this.lockRow("documents", document.id, transaction);
    return DocumentVerification.findOrBuildForDocument(document, {
      transaction,
    });
  }

  /**
   * Marks a document as Verified by a person. The content hash is taken from
   * the document as stored, so a later edit can be detected.
   *
   * @param verification the locked verification state.
   * @param document the document.
   * @param user the person verifying.
   * @param actor the actor information.
   * @throws AuthorizationError if the user may not verify the document.
   */
  static async verify(
    verification: DocumentVerification,
    document: Document,
    user: User,
    actor: VerificationActor
  ): Promise<void> {
    if (!(await VerificationRules.canVerify(user, verification))) {
      throw AuthorizationError(
        "Only an owner or Backup Owner can verify this document"
      );
    }

    const stored = await Document.findByPk(document.id, {
      transaction: actor.transaction,
      rejectOnEmpty: true,
    });

    verification.status = VerificationStatus.Verified;
    verification.verifiedAt = new Date();
    verification.verifiedById = user.id;
    verification.verifiedHash = VerificationRules.contentHash(stored);
    this.clearOutdated(verification);
    await verification.save({ transaction: actor.transaction });

    await this.emit("documents.verify", verification, document, actor);
  }

  /**
   * Flags a document as Outdated with a reason given by a reader.
   *
   * @param verification the locked verification state.
   * @param document the document.
   * @param user the person flagging.
   * @param reason the trimmed reason text.
   * @param actor the actor information.
   */
  static async flag(
    verification: DocumentVerification,
    document: Document,
    user: User,
    reason: string,
    actor: VerificationActor
  ): Promise<void> {
    verification.status = VerificationStatus.Outdated;
    verification.outdatedAt = new Date();
    verification.outdatedReasonKind = OutdatedReasonKind.Flag;
    verification.outdatedReasonText = reason;
    verification.outdatedById = user.id;
    await verification.save({ transaction: actor.transaction });

    await this.emit("documents.flag", verification, document, actor, {
      reasonKind: OutdatedReasonKind.Flag,
    });
    await this.emit("documents.outdate", verification, document, actor, {
      reasonKind: OutdatedReasonKind.Flag,
    });
  }

  /**
   * Marks a document as Outdated on behalf of a service. This can only lower
   * trust, a document that is already Outdated keeps its original reason. An
   * expired reason is ignored unless the verification has in fact expired.
   *
   * @param verification the locked verification state.
   * @param document the document.
   * @param reasonKind why the document is Outdated.
   * @param reasonText an optional explanation.
   * @param actor the actor information.
   * @param expectedHash when given, nothing changes unless the document is
   * Verified and its stored content still has this hash.
   * @param expectedVerifiedAt when given, an ISO time; nothing changes unless
   * the document is Verified and was last verified at this time.
   */
  static async markOutdated(
    verification: DocumentVerification,
    document: Document,
    reasonKind: OutdatedReasonKind.Expired | OutdatedReasonKind.Drift,
    reasonText: string | undefined,
    actor: VerificationActor,
    expectedHash?: string,
    expectedVerifiedAt?: string
  ): Promise<void> {
    if (verification.status === VerificationStatus.Outdated) {
      return;
    }

    // The caller judged a specific version of a Verified document. If it was
    // edited or re-verified since, that judgement no longer applies. The
    // content is read again under the lock to see the latest edit.
    if (expectedHash || expectedVerifiedAt) {
      if (verification.status !== VerificationStatus.Verified) {
        return;
      }
    }
    // A re-verify without an edit keeps the hash but moves the verification time.
    if (
      expectedVerifiedAt &&
      verification.verifiedAt?.getTime() !==
        new Date(expectedVerifiedAt).getTime()
    ) {
      return;
    }
    if (expectedHash) {
      const stored = await Document.findByPk(document.id, {
        transaction: actor.transaction,
        rejectOnEmpty: true,
      });
      if (VerificationRules.contentHash(stored) !== expectedHash) {
        return;
      }
    }

    // Check expiry again under the lock, the document may have been verified
    // since the service listed it, and a never verified document cannot expire.
    if (reasonKind === OutdatedReasonKind.Expired) {
      const validUntil = await VerificationRules.validUntil(
        verification,
        document
      );
      if (!validUntil || validUntil > new Date()) {
        return;
      }
    }

    verification.status = VerificationStatus.Outdated;
    verification.outdatedAt = new Date();
    verification.outdatedReasonKind = reasonKind;
    verification.outdatedReasonText = reasonText || null;
    verification.outdatedById = null;
    await verification.save({ transaction: actor.transaction });

    await this.emit("documents.outdate", verification, document, actor, {
      reasonKind,
    });
  }

  /**
   * Changes the owner and Backup Owner of a document. New owners must be able
   * to edit the document. Removing the owner makes the document Unowned.
   *
   * @param verification the locked verification state.
   * @param document the document.
   * @param changes the owner fields to change.
   * @param actor the actor information.
   * @throws ValidationError if a new owner cannot edit the document.
   */
  static async assign(
    verification: DocumentVerification,
    document: Document,
    changes: VerificationOwnerChanges,
    actor: VerificationActor
  ): Promise<void> {
    const wasOwned = verification.isOwned;
    let ownerUserId = verification.ownerUserId ?? null;
    let ownerGroupId = verification.ownerGroupId ?? null;
    let backupGroupId = verification.backupGroupId ?? null;

    if (changes.ownerUserId !== undefined) {
      ownerUserId = changes.ownerUserId;
      if (ownerUserId) {
        ownerGroupId = null;
      }
    }
    if (changes.ownerGroupId !== undefined) {
      ownerGroupId = changes.ownerGroupId;
      if (ownerGroupId) {
        ownerUserId = null;
      }
    }
    if (changes.backupGroupId !== undefined) {
      backupGroupId = changes.backupGroupId;
    }

    if (ownerUserId && ownerUserId !== verification.ownerUserId) {
      const user = await this.findUser(ownerUserId, actor);
      if (!(await VerificationRules.canEdit(user, document))) {
        throw ValidationError(
          "The new owner must be able to edit the document"
        );
      }
    }
    if (ownerGroupId && ownerGroupId !== verification.ownerGroupId) {
      const group = await this.findGroup(ownerGroupId, actor);
      if (!(await VerificationRules.canEdit(group, document))) {
        throw ValidationError(
          "The new owner must be able to edit the document"
        );
      }
    }
    if (backupGroupId && backupGroupId !== verification.backupGroupId) {
      const group = await this.findGroup(backupGroupId, actor);
      if (!(await VerificationRules.canEdit(group, document))) {
        throw ValidationError(
          "The Backup Owner must be able to edit the document"
        );
      }
    }

    const changed =
      ownerUserId !== (verification.ownerUserId ?? null) ||
      ownerGroupId !== (verification.ownerGroupId ?? null) ||
      backupGroupId !== (verification.backupGroupId ?? null);
    if (!changed) {
      return;
    }

    verification.backupGroupId = backupGroupId;
    if (wasOwned && !ownerUserId && !ownerGroupId) {
      await this.applyUnowned(verification, actor, document);
      return;
    }

    verification.ownerUserId = ownerUserId;
    verification.ownerGroupId = ownerGroupId;
    if (verification.isOwned) {
      verification.unownedAt = null;
    }
    await verification.save({ transaction: actor.transaction });

    await this.emit("documents.owner_change", verification, document, actor);
  }

  /**
   * Makes the actor, or a group the actor belongs to, the owner of an Unowned
   * document.
   *
   * @param verification the locked verification state.
   * @param document the document.
   * @param user the person claiming.
   * @param groupId an optional group to claim the document for.
   * @param actor the actor information.
   * @throws ValidationError if the document is owned, or the group is not one
   * the user belongs to that can edit the document.
   */
  static async claim(
    verification: DocumentVerification,
    document: Document,
    user: User,
    groupId: string | undefined,
    actor: VerificationActor
  ): Promise<void> {
    if (verification.isOwned) {
      throw ValidationError("This document already has an owner");
    }

    if (groupId) {
      const group = await this.findGroup(groupId, actor);
      const membership = await GroupUser.findOne({
        where: { groupId: group.id, userId: user.id },
        transaction: actor.transaction,
      });
      if (!membership) {
        throw ValidationError("You can only claim for a group you belong to");
      }
      if (!(await VerificationRules.canEdit(group, document))) {
        throw ValidationError("The group must be able to edit the document");
      }
      verification.ownerGroupId = group.id;
      verification.ownerUserId = null;
    } else {
      verification.ownerUserId = user.id;
      verification.ownerGroupId = null;
    }

    verification.unownedAt = null;
    await verification.save({ transaction: actor.transaction });

    await this.emit("documents.owner_change", verification, document, actor);
  }

  /**
   * Removes the owner of a document. A Verified document becomes Unverified,
   * and the time it became Unowned is stored. Emits `documents.owner_change`,
   * and `documents.unverify` when the status changed.
   *
   * @param verification the verification state, locked if from a request.
   * @param actor the actor information.
   * @param document the document, loaded when not given.
   */
  static async applyUnowned(
    verification: DocumentVerification,
    actor: VerificationActor,
    document?: Document
  ): Promise<void> {
    const target =
      document ??
      (await Document.findByPk(verification.documentId, {
        paranoid: false,
        transaction: actor.transaction,
        rejectOnEmpty: true,
      }));
    const wasVerified = verification.status === VerificationStatus.Verified;

    verification.ownerUserId = null;
    verification.ownerGroupId = null;
    verification.unownedAt = new Date();
    if (wasVerified) {
      verification.status = VerificationStatus.Unverified;
    }
    await verification.save({ transaction: actor.transaction });

    await this.emit("documents.owner_change", verification, target, actor);
    if (wasVerified) {
      await this.emit("documents.unverify", verification, target, actor);
    }
  }

  /**
   * Sets or removes the period override of a single document.
   *
   * @param verification the locked verification state.
   * @param months the period in months, or null to remove the override.
   * @param actor the actor information.
   */
  static async setDocumentPeriod(
    verification: DocumentVerification,
    months: number | null,
    actor: VerificationActor
  ): Promise<void> {
    verification.periodMonths = months;
    await verification.save({ transaction: actor.transaction });
  }

  /**
   * Sets or removes the period of a collection, or of the workspace when no
   * collection is given.
   *
   * @param collectionId the collection, or null for the workspace.
   * @param months the period in months, or null to remove it.
   * @param actor the actor information.
   * @returns the stored and effective period at that level.
   */
  static async setPeriod(
    collectionId: string | null,
    months: number | null,
    actor: VerificationActor
  ): Promise<VerificationPeriodSetting> {
    const { transaction } = actor;

    // Lock the parent row so that concurrent writes cannot both insert.
    if (collectionId) {
      await this.lockRow("collections", collectionId, transaction);
    } else {
      await this.lockRow("teams", actor.teamId, transaction);
    }

    const existing = await VerificationPeriod.findOne({
      where: { teamId: actor.teamId, collectionId },
      transaction,
    });

    if (months === null) {
      await existing?.destroy({ transaction });
    } else if (existing) {
      existing.months = months;
      await existing.save({ transaction });
    } else {
      await VerificationPeriod.create(
        { teamId: actor.teamId, collectionId, months },
        { transaction }
      );
    }

    return this.getPeriod(actor.teamId, collectionId, transaction);
  }

  /**
   * Reads the stored period of a collection, or of the workspace when no
   * collection is given, and the period in effect at that level.
   *
   * @param teamId the workspace.
   * @param collectionId the collection, or null for the workspace.
   * @param transaction an optional transaction to read in.
   * @returns the stored and effective period.
   */
  static async getPeriod(
    teamId: string,
    collectionId: string | null,
    transaction?: Transaction
  ): Promise<VerificationPeriodSetting> {
    const periods = await VerificationPeriod.findAll({
      where: {
        teamId,
        collectionId: collectionId ? { [Op.or]: [collectionId, null] } : null,
      },
      transaction,
    });
    const own = periods.find((p) => p.collectionId === collectionId);
    const workspace = periods.find((p) => !p.collectionId);

    return {
      months: own?.months ?? null,
      effective:
        own?.months ?? workspace?.months ?? DefaultVerificationPeriodMonths,
    };
  }

  /**
   * Records a verification event for a document, so that webhooks and other
   * processors receive it.
   *
   * @param name the event name.
   * @param verification the verification state after the change.
   * @param document the document the event is about.
   * @param actor the actor information, including the transaction.
   * @param data extra event data, such as the Outdated reason kind.
   */
  static async emit(
    name: VerificationEventName,
    verification: DocumentVerification,
    document: Pick<Document, "id" | "collectionId">,
    actor: VerificationActor,
    data: { reasonKind?: OutdatedReasonKind } = {}
  ) {
    await Event.create(
      {
        name,
        actorId: actor.actorId,
        teamId: actor.teamId,
        ip: actor.ip ?? null,
        authType: actor.authType ?? null,
        documentId: document.id,
        collectionId: document.collectionId,
        data: { status: verification.status, ...data },
      },
      { transaction: actor.transaction }
    );
  }

  private static async lockRow(
    table: "documents" | "collections" | "teams",
    id: string,
    transaction: Transaction
  ) {
    await sequelize.query(
      `SELECT id FROM "${table}" WHERE id = :id FOR UPDATE`,
      {
        replacements: { id },
        transaction,
      }
    );
  }

  private static clearOutdated(verification: DocumentVerification) {
    verification.outdatedAt = null;
    verification.outdatedReasonKind = null;
    verification.outdatedReasonText = null;
    verification.outdatedById = null;
  }

  private static async findUser(id: string, actor: VerificationActor) {
    const user = await User.findOne({
      where: { id, teamId: actor.teamId },
      transaction: actor.transaction,
    });
    if (!user || user.isSuspended) {
      throw ValidationError(
        "The user must be an active member of this workspace"
      );
    }
    return user;
  }

  private static async findGroup(id: string, actor: VerificationActor) {
    const group = await Group.findOne({
      where: { id, teamId: actor.teamId },
      transaction: actor.transaction,
    });
    if (!group) {
      throw ValidationError("The group must belong to this workspace");
    }
    return group;
  }
}
