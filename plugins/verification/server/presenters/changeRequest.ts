import { DocumentVerification, User } from "@server/models";
import type { ChangeRequest, Document } from "@server/models";
import type {
  ChangeRequestItem,
  ChangeRequestListItem,
} from "../../shared/changeRequests";
import { ChangeRequestService } from "../ChangeRequestService";
import { VerificationRules } from "../VerificationRules";
import { findUserRef } from "./verification";

/**
 * Presents a change request for a user, including what that user can do.
 *
 * @param request the request.
 * @param document the document, loaded with the user's memberships.
 * @param user the user viewing the request.
 * @param options `full` includes the contents and previous proposal, and
 * `verification` avoids loading the verification state again.
 * @returns the full item, or the list item when `full` is false.
 */
export function presentChangeRequest(
  request: ChangeRequest,
  document: Document,
  user: User,
  options: { full: true; verification?: DocumentVerification },
): Promise<ChangeRequestItem>;
export function presentChangeRequest(
  request: ChangeRequest,
  document: Document,
  user: User,
  options: { full: boolean; verification?: DocumentVerification },
): Promise<ChangeRequestItem | ChangeRequestListItem>;
export async function presentChangeRequest(
  request: ChangeRequest,
  document: Document,
  user: User,
  options: { full: boolean; verification?: DocumentVerification },
): Promise<ChangeRequestItem | ChangeRequestListItem> {
  const verification =
    options.verification ??
    (await DocumentVerification.findOrBuildForDocument(document));
  const [authorUser, acceptedBy, rejectedBy, abilities] = await Promise.all([
    request.authorUserId
      ? (request.authorUser ??
        User.findByPk(request.authorUserId, { paranoid: false }))
      : null,
    findUserRef(request.acceptedById),
    findUserRef(request.rejectedById),
    ChangeRequestService.abilitiesFor(request, document, verification, user),
  ]);

  const item: ChangeRequestListItem = {
    id: request.id,
    documentId: document.id,
    documentTitle: document.title,
    documentUrl: document.url,
    status: request.status,
    summary: request.summary,
    author:
      request.authorUserId && authorUser
        ? { type: "user", id: authorUser.id, name: authorUser.name }
        : { type: "service", name: request.authorServiceName ?? "" },
    title: request.title,
    proposalHash: VerificationRules.hashOf(request.title, request.content),
    baseTitle: request.baseTitle,
    submittedAt: request.submittedAt?.toISOString() ?? null,
    statusChangedAt: request.statusChangedAt?.toISOString() ?? null,
    createdAt: request.createdAt.toISOString(),
    acceptedBy,
    rejectedBy,
    rejectReason: request.rejectReason,
    abilities,
  };

  if (!options.full) {
    return item;
  }

  return {
    ...item,
    content: request.content,
    baseContent: request.baseContent,
    previousProposal: request.previousProposal,
  };
}
