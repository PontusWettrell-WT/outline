import { createHash } from "crypto";
import { Node } from "prosemirror-model";
import type { Transaction } from "sequelize";
import { withTrailingNode } from "@shared/editor/lib/trailingNode";
import type { ProsemirrorData } from "@shared/types";
import { parser, schema, serializer } from "@server/editor";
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
  Revision,
} from "@server/models";
import type { User } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import { ProsemirrorHelper } from "@server/models/helpers/ProsemirrorHelper";
import { can } from "@server/policies";
import type { Context } from "@server/types";
import { ChangeRequestStatus } from "../shared/changeRequests";
import type {
  ChangeRequestAbilities,
  ChangeRequestEventName,
} from "../shared/changeRequests";
import { VerificationStatus } from "../shared/types";
import type { AgentConflict } from "../shared/types";
import { VerificationRules } from "./VerificationRules";
import { VerificationService } from "./VerificationService";
import type { VerificationActor } from "./VerificationService";

/** The fields of a Draft that its author can change. */
export interface ChangeRequestDraftChanges {
  title?: string;
  content?: ProsemirrorData;
  summary?: string;
}

/** A proposal written by an agent. */
export interface ChangeRequestServiceProposal {
  title: string;
  /** The proposed text, as markdown. */
  text: string;
  summary: string;
  /** The hash of the document the proposal is based on. */
  baseHash: string;
  /** The Slack messages the proposal fixes. */
  conflicts: AgentConflict[];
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
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    if (!(await VerificationRules.isEligible(document))) {
      throw ValidationError(
        "Only published documents in shared collections can be changed by a request"
      );
    }

    // Lock and re-read, the base must be what is stored right now.
    await VerificationService.lockForDocument(document, actor.transaction);
    const stored = await Document.findByPk(document.id, {
      transaction: actor.transaction,
      rejectOnEmpty: true,
    });
    // The base hash is what submit and accept compare with, the base content
    // is for display, so it is filled in when the document has none stored.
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
        baseHash: VerificationRules.contentHash(stored),
        title: stored.title,
        content,
      },
      { transaction: actor.transaction }
    );
  }

  /**
   * Changes the title, content or summary of a Draft.
   *
   * @param request the Draft. It is read again under a lock, so a save that
   * loaded it before it was submitted cannot change the submitted request.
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
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    await this.lockAndReload(request, actor);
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
   * Opens a request written by an agent, directly as Open.
   *
   * @param document the document to propose a change to.
   * @param serviceName the name of the agent.
   * @param user the user of the agent's API key.
   * @param proposal the proposal.
   * @param actor the actor information.
   * @returns the opened request.
   * @throws ValidationError if the document is not eligible or the proposal
   * makes no changes.
   * @throws DocumentConflictError if the document differs from the base hash.
   */
  static async createFromService(
    document: Document,
    serviceName: string,
    user: User,
    proposal: ChangeRequestServiceProposal,
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    if (!(await VerificationRules.isEligible(document))) {
      throw ValidationError(
        "Only published documents in shared collections can be changed by a request"
      );
    }

    await VerificationService.lockForDocument(document, actor.transaction);
    const stored = await Document.findByPk(document.id, {
      transaction: actor.transaction,
      rejectOnEmpty: true,
    });
    if (VerificationRules.contentHash(stored) !== proposal.baseHash) {
      throw DocumentConflictError("The document changed since you read it");
    }
    await this.assertRoundTrips(stored);

    const content = stored.content ?? (await DocumentHelper.toJSON(stored));
    const now = new Date();
    const request = await ChangeRequest.create(
      {
        teamId: stored.teamId,
        documentId: stored.id,
        authorUserId: null,
        authorServiceName: serviceName,
        createdById: user.id,
        status: ChangeRequestStatus.Open,
        summary: proposal.summary,
        baseTitle: stored.title,
        baseContent: content,
        baseHash: proposal.baseHash,
        title: proposal.title,
        content: this.contentFromMarkdown(proposal.text),
        agentConflicts: proposal.conflicts,
        submittedAt: now,
        statusChangedAt: now,
      },
      { transaction: actor.transaction }
    );

    // Compare as stored, JSONB orders keys differently.
    await request.reload({ transaction: actor.transaction });
    this.assertChanged(request);

    await this.emit("changeRequests.create", request, stored, actor);
    return request;
  }

  /**
   * Replaces the base and proposal of an agent's own request that is Open or
   * needs a rebase, and opens it.
   *
   * @param request the request.
   * @param user the user of the agent's API key, who created the request.
   * @param proposal the new proposal.
   * @param actor the actor information.
   * @returns the Open request.
   * @throws AuthorizationError if the request is not the agent's own.
   * @throws ValidationError if the request is closed, the document is not
   * eligible or the proposal makes no changes.
   * @throws DocumentConflictError if the document differs from the base hash.
   */
  static async updateFromService(
    request: ChangeRequest,
    user: User,
    proposal: ChangeRequestServiceProposal,
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    const stored = await this.lockAndReload(request, actor);
    this.assertServiceOwn(request, user);
    if (
      request.status !== ChangeRequestStatus.Open &&
      request.status !== ChangeRequestStatus.NeedsRebase
    ) {
      throw ValidationError("This request can no longer be updated");
    }
    if (!(await VerificationRules.isEligible(stored))) {
      throw ValidationError(
        "This document can no longer receive change requests"
      );
    }
    if (VerificationRules.contentHash(stored) !== proposal.baseHash) {
      throw DocumentConflictError("The document changed since you read it");
    }
    await this.assertRoundTrips(stored);

    const content = stored.content ?? (await DocumentHelper.toJSON(stored));
    request.baseTitle = stored.title;
    request.baseContent = content;
    request.baseHash = proposal.baseHash;
    request.title = proposal.title;
    request.content = this.contentFromMarkdown(proposal.text);
    request.summary = proposal.summary;
    request.agentConflicts = proposal.conflicts;
    request.previousProposal = null;
    request.status = ChangeRequestStatus.Open;
    request.statusChangedAt = new Date();
    await request.save({ transaction: actor.transaction });

    await request.reload({ transaction: actor.transaction });
    this.assertChanged(request);
    return request;
  }

  /**
   * Withdraws an agent's own request that is Open or needs a rebase, also
   * when its document can no longer receive change requests, including when
   * it was deleted.
   *
   * @param request the request.
   * @param user the user of the agent's API key, who created the request.
   * @param actor the actor information.
   * @returns the withdrawn request.
   * @throws AuthorizationError if the request is not the agent's own.
   * @throws ValidationError if the request is closed.
   */
  static async withdrawFromService(
    request: ChangeRequest,
    user: User,
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    const stored = await this.lockAndReload(request, actor, {
      includeDeleted: true,
    });
    this.assertServiceOwn(request, user);
    if (
      request.status !== ChangeRequestStatus.Open &&
      request.status !== ChangeRequestStatus.NeedsRebase
    ) {
      throw ValidationError("This request can no longer be withdrawn");
    }

    request.status = ChangeRequestStatus.Withdrawn;
    request.statusChangedAt = new Date();
    await request.save({ transaction: actor.transaction });

    await this.emit("changeRequests.withdraw", request, stored, actor);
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
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    const stored = await this.lockAndReload(request, actor);
    this.assertEditableDraft(request, user);

    const summary = request.summary?.trim();
    if (!summary) {
      throw ValidationError("A summary is required");
    }
    this.assertChanged(request);
    if (VerificationRules.contentHash(stored) !== request.baseHash) {
      throw DocumentConflictError(
        "The document changed while you were writing"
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
    actor: VerificationActor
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
   * Starts updating a request that needs a rebase, or a Draft whose document
   * changed while it was written. The earlier proposal is kept for reference,
   * and the base and proposal become the document as it is stored now. The
   * request is a Draft until it is submitted again.
   *
   * @param request the request.
   * @param user the person updating, who must be its author.
   * @param actor the actor information.
   * @returns the request as a Draft.
   * @throws ValidationError if the request is neither a Draft nor needs a
   * rebase.
   */
  static async rebase(
    request: ChangeRequest,
    user: User,
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    const stored = await this.lockAndReload(request, actor);
    this.assertAuthor(request, user);
    if (
      request.status !== ChangeRequestStatus.NeedsRebase &&
      request.status !== ChangeRequestStatus.Draft
    ) {
      throw ValidationError(
        "Only a request that needs an update can be updated"
      );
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
    request.baseHash = VerificationRules.contentHash(stored);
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
   * @param request the request, which the user can see. Its status is checked
   * again under a lock.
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
    actor: VerificationActor
  ): Promise<ChangeRequestComment> {
    const document = await this.lockAndReload(request, actor);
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
      { transaction: actor.transaction }
    );

    await this.emit("changeRequests.comment", request, document, actor, {
      commentId: comment.id,
    });
    return comment;
  }

  /**
   * Accepts an Open request: applies its title and content to the document,
   * as one revision attributed to the author, and keeps a Verified document
   * Verified, stamped by the acceptor. Nothing is applied when the document
   * changed since the proposal was based on it: the request then needs a
   * rebase, and that change is kept, so the caller must not roll back.
   * Nothing at all changes when the proposal is not the one the owner
   * reviewed.
   *
   * @param ctx the API context, with the transaction that holds the locks.
   * @param request the request.
   * @param user the person accepting, an owner who is not the author.
   * @param proposalHash the hash of the proposal as the owner reviewed it.
   * @returns "accepted", "stale_proposal" when the proposal changed since it
   * was reviewed, or "conflict" when the document changed.
   * @throws ValidationError if the document is not eligible or the request is
   * not Open.
   * @throws AuthorizationError if the user may not accept the request.
   */
  static async accept(
    ctx: Context,
    request: ChangeRequest,
    user: User,
    proposalHash: string
  ): Promise<"accepted" | "stale_proposal" | "conflict"> {
    const actor = VerificationService.actorFromContext(ctx);
    const { transaction } = actor;
    const { document, verification } = await this.lockForReview(
      request,
      user,
      actor,
      [ChangeRequestStatus.Open]
    );

    // The request was read again under the lock, so this is what would be
    // applied: it must be exactly what the owner reviewed.
    if (this.proposalHashOf(request) !== proposalHash) {
      return "stale_proposal";
    }

    if (VerificationRules.contentHash(document) !== request.baseHash) {
      await this.markNeedsRebase(request, document, actor);
      return "conflict";
    }

    // Only a verification of the text as stored is carried over. An edit that
    // was saved but not yet seen by the edit detector was never verified, and
    // must not be covered by stamping this proposal as verified.
    const keepVerified =
      verification.status === VerificationStatus.Verified &&
      verification.verifiedHash === VerificationRules.contentHash(document);

    // Normalise as the editor and the API update path do, so that a live
    // editor saving this state back does not find a difference.
    let node = Node.fromJSON(schema, request.content);
    node = ProsemirrorHelper.assignMissingIds(node);
    document.text = serializer.serialize(node);
    node = withTrailingNode(node);
    document.title = request.title;
    document.content = node.toJSON();
    DocumentHelper.applyToState(document, node);

    document.lastModifiedById = request.authorUserId ?? user.id;
    await document.saveWithCtx(ctx);
    await Revision.createFromDocument(ctx, document);

    const now = new Date();
    if (keepVerified) {
      // Hash the content as stored, JSONB orders keys differently.
      const stored = await Document.findByPk(document.id, {
        transaction,
        rejectOnEmpty: true,
      });
      verification.verifiedAt = now;
      verification.verifiedById = user.id;
      verification.verifiedHash = VerificationRules.contentHash(stored);
      await verification.save({ transaction });
    }

    request.status = ChangeRequestStatus.Accepted;
    request.acceptedById = user.id;
    request.statusChangedAt = now;
    await request.save({ transaction });
    await this.emit("changeRequests.accept", request, document, actor);

    // The text changed, so the other open proposals are based on old text.
    const others = await ChangeRequest.findAll({
      where: {
        teamId: request.teamId,
        documentId: request.documentId,
        status: ChangeRequestStatus.Open,
      },
      order: [["createdAt", "ASC"]],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    for (const other of others) {
      await this.markNeedsRebase(other, document, actor);
    }

    return "accepted";
  }

  /**
   * Rejects a request that is Open or needs a rebase.
   *
   * @param request the request.
   * @param user the person rejecting, an owner who is not the author.
   * @param reason why, already trimmed.
   * @param actor the actor information.
   * @returns the rejected request.
   * @throws ValidationError if the document is not eligible or the request
   * cannot be rejected.
   * @throws AuthorizationError if the user may not reject the request.
   */
  static async reject(
    request: ChangeRequest,
    user: User,
    reason: string,
    actor: VerificationActor
  ): Promise<ChangeRequest> {
    const { document } = await this.lockForReview(request, user, actor, [
      ChangeRequestStatus.Open,
      ChangeRequestStatus.NeedsRebase,
    ]);

    request.status = ChangeRequestStatus.Rejected;
    request.rejectedById = user.id;
    request.rejectReason = reason;
    request.statusChangedAt = new Date();
    await request.save({ transaction: actor.transaction });

    await this.emit("changeRequests.reject", request, document, actor);
    return request;
  }

  /**
   * Loads a change request the user is allowed to see. A request is hidden,
   * as if missing, when the user cannot read its document, the document is not
   * eligible, or it is someone else's Draft, or the user is a guest and the request is
   * service-authored.
   *
   * @param id the request id.
   * @param user the person loading it.
   * @param options lock the document row, the transaction to read in, and
   * `allowIneligible` to leave the eligibility check to the caller, so that an
   * owner who can read the document is told why it can't be reviewed.
   * @returns the request with its document and verification state.
   * @throws NotFoundError if the request is not visible to the user.
   */
  static async loadVisible(
    id: string,
    user: User,
    options: {
      lock?: boolean;
      transaction?: Transaction;
      allowIneligible?: boolean;
    } = {}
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
      (!options.allowIneligible &&
        !(await VerificationRules.isEligible(document))) ||
      (request.status === ChangeRequestStatus.Draft &&
        request.authorUserId !== user.id) ||
      // Agent requests quote Slack, which guests may not see.
      (request.authorUserId === null && user.isGuest)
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
    user: User
  ): Promise<ChangeRequestAbilities> {
    const { status } = request;
    const isAuthor = request.authorUserId === user.id;
    const isDraft = status === ChangeRequestStatus.Draft;
    const isReviewable =
      status === ChangeRequestStatus.Open ||
      status === ChangeRequestStatus.NeedsRebase;
    const canReview =
      !isAuthor && (await VerificationRules.canVerify(user, verification));
    // A Draft can be updated when the document changed while it was written.
    const isStaleDraft =
      isDraft && VerificationRules.contentHash(document) !== request.baseHash;

    return {
      edit: isAuthor && isDraft,
      submit: isAuthor && isDraft,
      withdraw: isAuthor && (isDraft || isReviewable),
      rebase:
        isAuthor &&
        (status === ChangeRequestStatus.NeedsRebase || isStaleDraft),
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
    data: { commentId?: string } = {}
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
      { transaction: actor.transaction }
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
    options: { includeState?: boolean; includeDeleted?: boolean } = {}
  ): Promise<Document> {
    const { transaction } = actor;
    const paranoid = !options.includeDeleted;
    const stored = await Document.findByPk(request.documentId, {
      includeState: options.includeState,
      paranoid,
      transaction,
      rejectOnEmpty: true,
    });
    await VerificationService.lockForDocument(stored, transaction);
    await stored.reload({ paranoid, transaction });
    await request.reload({ transaction, lock: transaction.LOCK.UPDATE });
    return stored;
  }

  /**
   * Locks a request for an owner's review and checks that it can be reviewed:
   * the document is eligible, the request is in one of `statuses`, and the
   * user may verify the document and is not the author.
   *
   * @returns the document as stored, with its collaborative state, and its
   * verification state, both read under the lock.
   */
  private static async lockForReview(
    request: ChangeRequest,
    user: User,
    actor: VerificationActor,
    statuses: ChangeRequestStatus[]
  ): Promise<{ document: Document; verification: DocumentVerification }> {
    const document = await this.lockAndReload(request, actor, {
      includeState: true,
    });
    const verification = await DocumentVerification.findOrBuildForDocument(
      document,
      { transaction: actor.transaction }
    );

    if (!(await VerificationRules.isEligible(document))) {
      throw ValidationError(
        "This document can no longer receive change requests"
      );
    }
    if (!statuses.includes(request.status)) {
      throw ValidationError("This request can no longer be reviewed");
    }
    if (
      request.authorUserId === user.id ||
      !(await VerificationRules.canVerify(user, verification))
    ) {
      throw AuthorizationError(
        "Only an owner who did not propose it can review this request"
      );
    }

    return { document, verification };
  }

  /**
   * Moves a request to Needs Rebase, because its document changed.
   *
   * @param request the request, locked by the caller.
   * @param document the document as stored.
   * @param actor the actor information.
   */
  static async markNeedsRebase(
    request: ChangeRequest,
    document: Document,
    actor: VerificationActor
  ) {
    request.status = ChangeRequestStatus.NeedsRebase;
    request.statusChangedAt = new Date();
    await request.save({ transaction: actor.transaction });
    await this.emit("changeRequests.needs_rebase", request, document, actor);
  }

  /**
   * The hash of a proposal as an owner reviews it: its title and content and
   * the base they are proposed against, so the same text proposed against
   * another base is a different proposal.
   *
   * @param request the request, as stored.
   * @returns the SHA-256 hex digest.
   */
  static proposalHashOf(
    request: Pick<ChangeRequest, "title" | "content" | "baseHash">
  ): string {
    return createHash("sha256")
      .update(
        JSON.stringify({
          proposal: VerificationRules.hashOf(request.title, request.content),
          baseHash: request.baseHash,
        })
      )
      .digest("hex");
  }

  /**
   * Checks that the stored content survives an export to markdown and back,
   * so a proposal written as markdown cannot drop content the agent never saw.
   *
   * @param stored the document as stored.
   * @throws ValidationError if the content changes on the way.
   */
  static async assertRoundTrips(stored: Document): Promise<void> {
    const content = stored.content ?? (await DocumentHelper.toJSON(stored));
    const roundTripped = this.contentFromMarkdown(
      await DocumentHelper.toMarkdown(stored, { includeTitle: false })
    );
    if (canonicalJSON(roundTripped) !== canonicalJSON(content)) {
      throw ValidationError(
        "This page has content the agent can't edit safely"
      );
    }
  }

  private static assertChanged(request: ChangeRequest) {
    // Compared with the base as shown, which is filled in when the document
    // had no stored content, rather than with the base hash.
    if (
      VerificationRules.hashOf(request.title, request.content) ===
      VerificationRules.hashOf(request.baseTitle, request.baseContent)
    ) {
      throw ValidationError("Your proposal makes no changes");
    }
  }

  /** Parses markdown the way an edit is saved, ready to store. */
  private static contentFromMarkdown(text: string): ProsemirrorData {
    const node = parser.parse(text);
    if (!node) {
      throw ValidationError("Invalid document content");
    }
    return withTrailingNode(ProsemirrorHelper.assignMissingIds(node)).toJSON();
  }

  private static assertServiceOwn(request: ChangeRequest, user: User) {
    if (!request.authorServiceName || request.createdById !== user.id) {
      throw AuthorizationError("This request was not created by this service");
    }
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

/** JSON with object keys sorted at every level, as JSONB does not keep order. */
function canonicalJSON(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0
          )
        )
      : inner
  );
}
