import env from "@server/env";
import { Document, User } from "@server/models";
import type {
  ChangeRequest,
  ChangeRequestComment,
  DocumentVerification,
} from "@server/models";
import { can } from "@server/policies";
import type {
  ChangeRequestEventName,
  ChangeRequestServiceItem,
} from "../../shared/changeRequests";
import type { VerificationServiceOwner } from "../../shared/types";
import { findOwners } from "./serviceItem";

interface Input {
  request: ChangeRequest;
  document: Document;
  verification: DocumentVerification;
  event: ChangeRequestEventName;
  /** The comment, for `changeRequests.comment`. */
  comment: ChangeRequestComment | null;
}

/**
 * Presents a change request event for outline-kms, with the people to email.
 * The content of the proposal is left out.
 *
 * @param input the request, its document and verification state, the event and
 * the comment the event is about.
 * @returns the service item.
 */
export async function presentChangeRequestServiceItem({
  request,
  document,
  verification,
  event,
  comment,
}: Input): Promise<ChangeRequestServiceItem> {
  const [author, commenter] = await Promise.all([
    request.authorUserId ? User.findByPk(request.authorUserId) : null,
    comment ? User.findByPk(comment.userId) : null,
  ]);

  // Service authors have no email, so they get none. An author who can no
  // longer read the document gets none either.
  const authorRecipients: VerificationServiceOwner[] =
    author &&
    !author.suspendedAt &&
    author.email &&
    (await canRead(author, document))
      ? [{ name: author.name, email: author.email }]
      : [];

  // Agent requests quote Slack, which guests may not see.
  const ownerOptions = { excludeGuests: request.authorUserId === null };

  let recipients: VerificationServiceOwner[];
  switch (event) {
    case "changeRequests.accept":
    case "changeRequests.reject":
    case "changeRequests.needs_rebase":
      recipients = authorRecipients;
      break;
    case "changeRequests.comment": {
      const everyone = [
        ...authorRecipients,
        ...(await findOwners(verification, ownerOptions)),
      ];
      const seen = new Set<string>(
        commenter?.email ? [commenter.email.toLowerCase()] : []
      );
      recipients = everyone.filter((recipient) => {
        const key = recipient.email.toLowerCase();
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
      break;
    }
    default:
      recipients = await findOwners(verification, ownerOptions);
  }

  return {
    id: request.id,
    event,
    documentId: document.id,
    documentTitle: document.title,
    url: `${env.URL}/change-requests/${request.id}`,
    summary: request.summary,
    status: request.status,
    authorName: author?.name ?? request.authorServiceName ?? "",
    rejectReason: request.rejectReason,
    comment:
      comment && commenter
        ? { text: comment.text, authorName: commenter.name }
        : null,
    statusChangedAt: request.statusChangedAt?.toISOString() ?? null,
    recipients,
  };
}

/**
 * Whether a user can read a document, loaded with the user's memberships.
 *
 * @param user the user.
 * @param document the document.
 * @returns true if the user can read it.
 */
async function canRead(user: User, document: Document): Promise<boolean> {
  const withMembership = await Document.findByPk(document.id, {
    userId: user.id,
  });
  return !!withMembership && !!can(user, "read", withMembership);
}
