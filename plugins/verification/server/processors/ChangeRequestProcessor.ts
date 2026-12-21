import { Document, ChangeRequest } from "@server/models";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import { sequelize } from "@server/storage/database";
import type { DocumentEvent, Event as TEvent } from "@server/types";
import { ChangeRequestStatus } from "../../shared/changeRequests";
import { ChangeRequestService } from "../ChangeRequestService";
import { VerificationRules } from "../VerificationRules";
import { VerificationService } from "../VerificationService";

/**
 * Moves Open change requests to Needs Rebase when their document's text
 * changes, so that they are no longer based on the current text.
 */
export class ChangeRequestProcessor extends BaseProcessor {
  static applicableEvents: TEvent["name"][] = [
    "documents.update",
    "documents.title_change",
    "documents.restore",
  ];

  /**
   * Handles an applicable event.
   *
   * @param event the event to process.
   */
  async perform(event: TEvent) {
    if (
      event.name !== "documents.update" &&
      event.name !== "documents.title_change" &&
      event.name !== "documents.restore"
    ) {
      return;
    }
    await this.handleDocumentChange(event);
  }

  private async handleDocumentChange(event: DocumentEvent) {
    await sequelize.transaction(async (transaction) => {
      const document = await Document.findByPk(event.documentId, {
        transaction,
      });
      if (!document) {
        return;
      }

      // Serialise with a concurrent accept, which also holds this lock.
      await VerificationService.lockForDocument(document, transaction);

      // Read again under the lock, the hash must match what is stored now.
      const stored = await Document.findByPk(document.id, {
        transaction,
        rejectOnEmpty: true,
      });
      const hash = VerificationRules.contentHash(stored);

      const open = await ChangeRequest.findAll({
        where: {
          teamId: stored.teamId,
          documentId: stored.id,
          status: ChangeRequestStatus.Open,
        },
        order: [["createdAt", "ASC"]],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const actor = {
        actorId: event.actorId ?? null,
        teamId: event.teamId,
        ip: event.ip ?? null,
        authType: event.authType ?? null,
        transaction,
      };

      for (const request of open) {
        if (request.baseHash !== hash) {
          await ChangeRequestService.markNeedsRebase(request, stored, actor);
        }
      }
    });
  }
}
