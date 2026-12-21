import type { ProsemirrorData } from "@shared/types";
import type { VerificationPersonRef, VerificationServiceOwner } from "./types";

/** The lifecycle status of a change request. */
export enum ChangeRequestStatus {
  Draft = "draft",
  Open = "open",
  NeedsRebase = "needs_rebase",
  Accepted = "accepted",
  Rejected = "rejected",
  Withdrawn = "withdrawn",
}

/** What the current user can do with a change request. */
export interface ChangeRequestAbilities {
  edit: boolean;
  submit: boolean;
  withdraw: boolean;
  rebase: boolean;
  accept: boolean;
  reject: boolean;
  comment: boolean;
}

/** The proposal as it was before the last rebase. */
export interface ChangeRequestPreviousProposal {
  title: string;
  content: ProsemirrorData;
  baseTitle: string;
  baseContent: ProsemirrorData;
}

export interface ChangeRequestItem {
  id: string;
  documentId: string;
  documentTitle: string;
  documentUrl: string;
  status: ChangeRequestStatus;
  summary: string | null;
  author:
    | { type: "user"; id: string; name: string }
    | { type: "service"; name: string };
  title: string;
  content: ProsemirrorData;
  /**
   * The hash of the proposed title and content. Accepting requires it, so a
   * proposal that changed after it was reviewed is never applied.
   */
  proposalHash: string;
  baseTitle: string;
  baseContent: ProsemirrorData;
  previousProposal: ChangeRequestPreviousProposal | null;
  submittedAt: string | null;
  statusChangedAt: string | null;
  createdAt: string;
  acceptedBy: VerificationPersonRef | null;
  rejectedBy: VerificationPersonRef | null;
  rejectReason: string | null;
  abilities: ChangeRequestAbilities;
}

export type ChangeRequestListItem = Omit<
  ChangeRequestItem,
  "content" | "baseContent" | "previousProposal"
>;

export interface ChangeRequestCommentItem {
  id: string;
  text: string;
  createdAt: string;
  user: VerificationPersonRef;
}

export type ChangeRequestEventName =
  | "changeRequests.create"
  | "changeRequests.accept"
  | "changeRequests.reject"
  | "changeRequests.needs_rebase"
  | "changeRequests.withdraw"
  | "changeRequests.comment";

/** A change request event and the people to email about it, for outline-kms. */
export interface ChangeRequestServiceItem {
  id: string;
  event: ChangeRequestEventName;
  documentId: string;
  documentTitle: string;
  /** The page of the request. */
  url: string;
  summary: string | null;
  status: ChangeRequestStatus;
  authorName: string;
  rejectReason: string | null;
  /** The comment the event is about, only for `changeRequests.comment`. */
  comment: { text: string; authorName: string } | null;
  statusChangedAt: string | null;
  recipients: VerificationServiceOwner[];
}
