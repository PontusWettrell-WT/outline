import type { Transaction } from "sequelize";
import { Document, DocumentVerification, Event } from "@server/models";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import { sequelize } from "@server/storage/database";
import type {
  DocumentEvent,
  Event as TEvent,
  GroupEvent,
  UserEvent,
} from "@server/types";
import { VerificationStatus } from "../../shared/types";
import { VerificationRules } from "../VerificationRules";
import type { VerificationActor } from "../VerificationService";
import { VerificationService } from "../VerificationService";

/**
 * Reacts to edits of Verified documents and to owners leaving the workspace.
 */
export class VerificationProcessor extends BaseProcessor {
  static applicableEvents: TEvent["name"][] = [
    "documents.update",
    "documents.title_change",
    "users.suspend",
    "users.delete",
    "groups.delete",
  ];

  /**
   * Handles an applicable event.
   *
   * @param event the event to process.
   */
  async perform(event: TEvent) {
    switch (event.name) {
      case "documents.update":
      case "documents.title_change":
        return this.handleDocumentChange(event);
      case "users.suspend":
      case "users.delete":
        return this.handleUserLeft(event);
      case "groups.delete":
        return this.handleGroupDeleted(event);
      default:
    }
  }

  private async handleDocumentChange(event: DocumentEvent) {
    if (
      event.name !== "documents.update" &&
      event.name !== "documents.title_change"
    ) {
      return;
    }

    await sequelize.transaction(async (transaction) => {
      const document = await Document.findByPk(event.documentId, {
        transaction,
      });
      if (!document) {
        return;
      }

      // Lock so that this runs one after the other with a concurrent verify.
      const verification = await VerificationService.lockForDocument(
        document,
        transaction
      );
      if (verification.status !== VerificationStatus.Verified) {
        return;
      }

      // Read again under the lock, the hash must match what is stored now.
      const stored = await Document.findByPk(document.id, {
        transaction,
        rejectOnEmpty: true,
      });
      if (VerificationRules.contentHash(stored) === verification.verifiedHash) {
        return;
      }

      verification.status = VerificationStatus.Unverified;
      await verification.save({ transaction });
      await this.emit(
        "documents.unverify",
        verification,
        this.actorFor(event, transaction),
        stored
      );
    });
  }

  private async handleUserLeft(event: UserEvent) {
    if (event.name !== "users.suspend" && event.name !== "users.delete") {
      return;
    }

    await sequelize.transaction(async (transaction) => {
      const rows = await DocumentVerification.findAll({
        where: { ownerUserId: event.userId, teamId: event.teamId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const actor = this.actorFor(event, transaction);

      for (const row of rows) {
        await this.handOver(row, null, actor);
      }
    });
  }

  private async handleGroupDeleted(event: GroupEvent) {
    if (event.name !== "groups.delete") {
      return;
    }

    await sequelize.transaction(async (transaction) => {
      const groupId = event.modelId;
      const actor = this.actorFor(event, transaction);

      const owned = await DocumentVerification.findAll({
        where: { ownerGroupId: groupId, teamId: event.teamId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      for (const row of owned) {
        await this.handOver(row, groupId, actor);
      }

      const backed = await DocumentVerification.findAll({
        where: { backupGroupId: groupId, teamId: event.teamId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      for (const row of backed) {
        row.backupGroupId = null;
        await row.save({ transaction });
      }
    });
  }

  /**
   * Moves a row to its Backup Owner, or makes it Unowned if there is none.
   *
   * @param row the verification state that lost its owner.
   * @param deletedGroupId the group that was deleted, if any.
   * @param actor the actor information.
   */
  private async handOver(
    row: DocumentVerification,
    deletedGroupId: string | null,
    actor: VerificationActor
  ) {
    const backupGroupId =
      row.backupGroupId && row.backupGroupId !== deletedGroupId
        ? row.backupGroupId
        : null;

    if (!backupGroupId) {
      row.backupGroupId = null;
      await VerificationService.applyUnowned(row, actor);
      return;
    }

    row.ownerUserId = null;
    row.ownerGroupId = backupGroupId;
    row.backupGroupId = null;
    await row.save({ transaction: actor.transaction });

    const document = await Document.findByPk(row.documentId, {
      paranoid: false,
      transaction: actor.transaction,
      rejectOnEmpty: true,
    });
    await this.emit("documents.owner_change", row, actor, document);
  }

  private actorFor(
    event: DocumentEvent | UserEvent | GroupEvent,
    transaction: Transaction
  ): VerificationActor {
    return {
      actorId: event.actorId ?? null,
      teamId: event.teamId,
      ip: event.ip ?? null,
      transaction,
    };
  }

  private async emit(
    name: "documents.unverify" | "documents.owner_change",
    verification: DocumentVerification,
    actor: VerificationActor,
    document: Pick<Document, "id" | "collectionId">
  ) {
    await Event.create(
      {
        name,
        actorId: actor.actorId,
        teamId: actor.teamId,
        ip: actor.ip ?? null,
        documentId: document.id,
        collectionId: document.collectionId,
        data: { status: verification.status },
      },
      { transaction: actor.transaction }
    );
  }
}
