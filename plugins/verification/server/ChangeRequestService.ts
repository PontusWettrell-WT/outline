import { Node } from "prosemirror-model";
import type { Transaction } from "sequelize";
import type { ProsemirrorData } from "@shared/types";
import { schema } from "@server/editor";
import {
  AuthorizationError,
  DocumentConflictError,
  NotFoundError,
  ValidationError,
} from "@server/errors";
import {
  ChangeRequest,
  ChangeRequestComment,
  Document,
  DocumentVerification,
  Event,
} from "@server/models";
import type { User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { can } from "@server/policies";
import { ChangeRequestStatus } from "../shared/changeRequests";
import type {
  ChangeRequestAbilities,
  ChangeRequestEventName,
} from "../shared/changeRequests";
import { VerificationRules } from "./VerificationRules";
import { VerificationService } from "./VerificationService";
import type { VerificationActor } from "./VerificationService";

/** The fields of a Draft that its author can change. */
export interface ChangeRequestDraftChanges {
  title?: string;
  content?: ProsemirrorData;
  summary?: string;
}

/** What is needed to act on a request: the request and what it belongs to. */
export interface LoadedChangeRequest {
  request: ChangeRequest;
  document: Document;
  verification: DocumentVerification;
}

/** The lifecycle of change requests: proposed edits to a document. */
export class ChangeRequestService {
  /**
   * Starts a Draft proposal. The base and the proposal both start as the
   * stored title and content of the document.
   *
   * @param document the document to propose a change to.
   * @param user the person writing the proposal.
   * @param actor the actor information.
   * @returns the new Draft.
   * @throws ValidationError if the document is not eligible.
   */
  static async createDraft(
    document: Document,
    user: User,
    actor: VerificationActor,
  ): Promise<ChangeRequest> {
    if (!(await VerificationRules.isEligible(document))) {
      throw ValidationError(
        "Only published documents in shared collections can be changed by a request",
      );
    }

    // Lock and re-read, the base must be what is stored right now.
    await VerificationService.lockForDocument(document, actor.transaction);
    const stored = await Document.findByPk(document.id, {
      transaction: actor.transaction,
      rejectOnEmpty: true,
    });
    const content = stored.content ?? (await DocumentHelper.toJSON(stored));

    return ChangeRequest.create(
      {
        teamId: stored.teamId,
        documentId: stored.id,
        authorUserId: user.id,
        createdById: user.id,
        status: ChangeRequestStatus.Draft,
        baseTitle: stored.title,
        baseContent: content,
        baseHash: VerificationRules.hashOf(stored.title, content),
        title: stored.title,
        content,
      },
      { transaction: actor.transaction },
    );
  }

  /**
   * Changes the title, content or summary of a Draft.
   *
   * @param request the Draft.
   * @param user the person updating, who must be its author.
   * @param changes the fields to change.
   * @param actor the actor information.
   * @returns the saved request.
   * @throws ValidationError if the request is not a Draft or a value is invalid.
   */
  static async updateDraft(
    request: ChangeRequest,
    user: User,
    changes: ChangeRequestDraftChanges,
    actor: VerificationActor,
  ): Promise<ChangeRequest> {
    this.assertEditableDraft(request, user);

    if (changes.content !== undefined) {
      try {
        Node.fromJSON(schema, changes.content).check();
      } catch (_err) {
        throw ValidationError("Invalid document content");
      }
      request.content = changes.content;
    }
    if (changes.title !== undefined) {
      request.title = changes.title;
    }
    if (changes.summary !== undefined) {
      request.summary = changes.summary.trim();
    }

    await request.save({ transaction: actor.transaction });
    return request;
  }

  /**
   * Submits a Draft for review by the Document Owner.
   *
   * @param request the Draft, loaded in the actor's transaction.
   * @param user the person submitting, who must be its author.
   * @param actor the actor information.
   * @returns the opened request.
   * @throws ValidationError if there is no summary or the proposal makes no changes.
   * @throws DocumentConflictError if the document changed since the Draft was started.
   */
  static async submit(
    request: ChangeRequest,
    user: User,
    actor: VerificationActor,
  ): Promise<ChangeRequest> {
    const stored = await this.lockAndReload(request, actor);
    this.assertEditableDraft(request, user);

    const summary = request.summary?.trim();
    if (!summary) {
      throw ValidationError("A summary is required");
    }
    if (
      VerificationRules.hashOf(request.title, request.content) ===
      request.baseHash
    ) {
      throw ValidationError("Your proposal makes no changes");
    }
    if (VerificationRules.contentHash(stored) !== request.baseHash) {
      throw DocumentConflictError(
        "The document changed while you were writing",
      );
    }

    const now = new Date();
    request.summary = summary;
    request.status = ChangeRequestStatus.Open;
    request.submittedAt = now;
    request.statusChangedAt = now;
    request.previousProposal = null;
    await request.save({ transaction: actor.transaction });

    await this.emit("changeRequests.create", request, stored, actor);
    return request;
  }

  /**
   * Withdraws a request. A Draft that was never submitted is deleted instead.
   *
   * @param request the request.
   * @param user the person withdrawing, who must be its author.
   * @param actor the actor information.
   * @returns the withdrawn request, or null if it was deleted.
   * @throws ValidationError if the request is already closed.
   */
  static async withdraw(
    request: ChangeRequest,
    user: User,
    actor: VerificationActor,
  ): Promise<ChangeRequest | null> {
    const stored = await this.lockAndReload(request, actor);
    this.assertAuthor(request, user);
    if (
      request.status !== ChangeRequestStatus.Draft &&
      request.status !== ChangeRequestStatus.Open &&
      request.status !== ChangeRequestStatus.NeedsRebase
    ) {
      throw ValidationError("This request can no longer be withdrawn");
    }

    if (!request.isSubmitted) {
      await request.destroy({ transaction: actor.transaction });
      return null;
    }

    request.status = ChangeRequestStatus.Withdrawn;
    request.statusChangedAt = new Date();
    await request.save({ transaction: actor.transaction });

    await this.emit("changeRequests.withdraw", request, stored, actor);
    return request;
  }

  /**
   * Starts updating a request that needs a rebase. The earlier proposal is
   * kept for reference, and the base and proposal become the document as it
   * is stored now. The request is a Draft until it is submitted again.
   *
   * @param request the request.
   * @param user the person updating, who must be its author.
   * @param actor the actor information.
   * @returns the request as a Draft.
   * @throws ValidationError if the request does not need a rebase.
   */
  static async rebase(
    request: ChangeRequest,
    user: User,
    actor: VerificationActor,
  ): Promise<ChangeRequest> {
    const stored = await this.lockAndReload(request, actor);
    this.assertAuthor(request, user);
    if (request.status !== ChangeRequestStatus.NeedsRebase) {
      throw ValidationError("Only a request that needs an update can be updated");
    }

    const content = stored.content ?? (await DocumentHelper.toJSON(stored));
    request.previousProposal = {
      title: request.title,
      content: request.content,
      baseTitle: request.baseTitle,
      baseContent: request.baseContent,
    };
    request.baseTitle = stored.title;
    request.baseContent = content;
    request.baseHash = VerificationRules.hashOf(stored.title, content);
    request.title = stored.title;
    request.content = content;
    request.status = ChangeRequestStatus.Draft;
    await request.save({ transaction: actor.transaction });
    return request;
  }

  /**
   * Adds a comment to a request. Closed requests can be discussed, Drafts
   * cannot.
   *
   * @param request the request, which the user can see.
   * @param user the commenter.
   * @param text the comment, already trimmed.
   * @param actor the actor information.
   * @returns the comment.
   * @throws ValidationError if the request is a Draft.
   */
  static async comment(
    request: ChangeRequest,
    user: User,
    text: string,
    actor: VerificationActor,
  ): Promise<ChangeRequestComment> {
    if (request.status === ChangeRequestStatus.Draft) {
      throw ValidationError("A Draft cannot be commented on");
    }

    const comment = await ChangeRequestComment.create(
      {
        teamId: request.teamId,
        changeRequestId: request.id,
        userId: user.id,
        text,
      },
      { transaction: actor.transaction },
    );
    const document = await Document.findByPk(request.documentId, {
      transaction: actor.transaction,
      rejectOnEmpty: true,
    });

    await this.emit("changeRequests.comment", request, document, actor, {
      commentId: comment.id,
    });
    return comment;
  }

  /**
   * Loads a change request the user is allowed to see. A request is hidden,
   * as if missing, when the user cannot read its document, the document is not
   * eligible, or it is someone else's Draft.
   *
   * @param id the request id.
   * @param user the person loading it.
   * @param options lock the document row, and the transaction to read in.
   * @returns the request with its document and verification state.
   * @throws NotFoundError if the request is not visible to the user.
   */
  static async loadVisible(
    id: string,
    user: User,
    options: { lock?: boolean; transaction?: Transaction } = {},
  ): Promise<LoadedChangeRequest> {
    const { transaction } = options;
    const request = await ChangeRequest.findOne({
      where: { id, teamId: user.teamId },
      transaction,
    });
    if (!request) {
      throw NotFoundError("Change request not found");
    }

    const document = await Document.findByPk(request.documentId, {
      userId: user.id,
      transaction,
    });
    if (
      !document ||
      !can(user, "read", document) ||
      !(await VerificationRules.isEligible(document)) ||
      (request.status === ChangeRequestStatus.Draft &&
        request.authorUserId !== user.id)
    ) {
      throw NotFoundError("Change request not found");
    }

    const verification =
      options.lock && transaction
        ? await VerificationService.lockForDocument(document, transaction)
        : await DocumentVerification.findOrBuildForDocument(document, {
            transaction,
          });

    return { request, document, verification };
  }

  /**
   * What the user can do with a request.
   *
   * @param request the request.
   * @param document the document, loaded with the user's memberships.
   * @param verification the verification state of the document.
   * @param user the user viewing the request.
   * @returns the abilities.
   */
  static async abilitiesFor(
    request: ChangeRequest,
    document: Document,
    verification: DocumentVerification,
    user: User,
  ): Promise<ChangeRequestAbilities> {
    const { status } = request;
    const isAuthor = request.authorUserId === user.id;
    const isDraft = status === ChangeRequestStatus.Draft;
    const isReviewable =
      status === ChangeRequestStatus.Open ||
      status === ChangeRequestStatus.NeedsRebase;
    const canReview =
      !isAuthor && (await VerificationRules.canVerify(user, verification));

    return {
      edit: isAuthor && isDraft,
      submit: isAuthor && isDraft,
      withdraw: isAuthor && (isDraft || isReviewable),
      rebase: isAuthor && status === ChangeRequestStatus.NeedsRebase,
      accept: status === ChangeRequestStatus.Open && canReview,
      reject: isReviewable && canReview,
      comment: !isDraft && !!can(user, "read", document),
    };
  }

  /**
   * Records a change request event, as `VerificationService.emit` does for
   * verification changes, so processors and webhooks receive it.
   *
   * @param name the event name.
   * @param request the request after the change.
   * @param document the document the request is about.
   * @param actor the actor information, including the transaction.
   * @param data extra event data.
   */
  static async emit(
    name: ChangeRequestEventName,
    request: ChangeRequest,
    document: Pick<Document, "id" | "collectionId">,
    actor: VerificationActor,
    data: { commentId?: string } = {},
  ) {
    await Event.create(
      {
        name,
        modelId: request.id,
        actorId: actor.actorId,
        teamId: actor.teamId,
        ip: actor.ip ?? null,
        authType: actor.authType ?? null,
        documentId: document.id,
        collectionId: document.collectionId,
        data: { status: request.status, ...data },
      },
      { transaction: actor.transaction },
    );
  }

  /**
   * Takes the document lock, then reads the request again with a row lock, so
   * a concurrent change to its status is seen before it is checked.
   *
   * @returns the document as stored, read after the lock was taken.
   */
  private static async lockAndReload(
    request: ChangeRequest,
    actor: VerificationActor,
  ): Promise<Document> {
    const { transaction } = actor;
    const stored = await Document.findByPk(request.documentId, {
      transaction,
      rejectOnEmpty: true,
    });
    await VerificationService.lockForDocument(stored, transaction);
    await stored.reload({ transaction });
    await request.reload({ transaction, lock: transaction.LOCK.UPDATE });
    return stored;
  }

  private static assertAuthor(request: ChangeRequest, user: User) {
    if (request.authorUserId !== user.id) {
      throw AuthorizationError("Only the author can change this request");
    }
  }

  private static assertEditableDraft(request: ChangeRequest, user: User) {
    this.assertAuthor(request, user);
    if (request.status !== ChangeRequestStatus.Draft) {
      throw ValidationError("Only a Draft can be changed");
    }
  }
}
