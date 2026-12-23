/** The verification status of a document. */
export enum VerificationStatus {
  Verified = "verified",
  Unverified = "unverified",
  Outdated = "outdated",
}

/** The reason a document was marked as outdated. */
export enum OutdatedReasonKind {
  Flag = "flag",
  Expired = "expired",
  Drift = "drift",
}

/** The workspace default verification period, in months. */
export const DefaultVerificationPeriodMonths = 6;

/** The shortest allowed verification period, in months. */
export const MinVerificationPeriodMonths = 1;

/** The longest allowed verification period, in months. */
export const MaxVerificationPeriodMonths = 24;

export interface VerificationPersonRef {
  id: string;
  name: string;
}

export type VerificationOwnerRef =
  | { type: "user"; id: string; name: string }
  | { type: "group"; id: string; name: string };

export interface VerificationAbilities {
  verify: boolean;
  flag: boolean;
  assign: boolean;
  claim: boolean;
  setPeriod: boolean;
  proposeChange: boolean;
}

export interface VerificationInfo {
  documentId: string;
  eligible: boolean;
  status: VerificationStatus;
  owner: VerificationOwnerRef | null;
  backupOwner: VerificationPersonRef | null;
  verifiedAt: string | null;
  verifiedBy: VerificationPersonRef | null;
  validUntil: string | null;
  outdatedAt: string | null;
  outdatedReason: {
    kind: OutdatedReasonKind;
    text: string | null;
    by: VerificationPersonRef | null;
  } | null;
  periodMonths: number;
  periodOverrideMonths: number | null;
  abilities: VerificationAbilities;
  openChangeRequestCount: number;
}

/** A person to notify about a document, as returned to the service API. */
export interface VerificationServiceOwner {
  name: string;
  email: string;
}

/** A document and its verification state, as returned to outline-kms. */
export interface VerificationServiceItem {
  documentId: string;
  title: string;
  url: string;
  collectionName: string;
  status: VerificationStatus;
  validUntil: string | null;
  outdatedAt: string | null;
  outdatedReason: VerificationInfo["outdatedReason"];
  unownedAt: string | null;
  owners: VerificationServiceOwner[];
}

/** The number of days before expiry at which a verified document needs attention. */
export const ExpiringSoonDays = 14;

/** Why a document needs its owner's attention. */
export enum AttentionKind {
  Outdated = "outdated",
  Expiring = "expiring",
  Unverified = "unverified",
}

/** How the current user relates to a document they are responsible for. */
export type MyDocumentOwnership =
  | { kind: "user" }
  | { kind: "group"; name: string }
  | { kind: "backup"; name: string };

/** A document the current user owns, as returned by `verifications.mine`. */
export interface MyDocumentItem {
  documentId: string;
  title: string;
  url: string;
  collectionName: string;
  status: VerificationStatus;
  ownership: MyDocumentOwnership;
  verifiedAt: string | null;
  validUntil: string | null;
  outdatedAt: string | null;
  outdatedReason: VerificationInfo["outdatedReason"];
  attention: AttentionKind | null;
}

/** Why a change request needs the current user's attention. */
export enum ChangeRequestAttentionKind {
  /** An open request on a document the user owns. */
  Review = "review",
  /** The user's own request, which the document's changes made stale. */
  NeedsUpdate = "needs_update",
  /** The user's own open request, waiting for the owner's review. */
  Waiting = "waiting",
}

/** A change request that needs the current user's attention. */
export interface MyChangeRequestItem {
  changeRequestId: string;
  documentId: string;
  documentTitle: string;
  collectionName: string;
  summary: string | null;
  authorName: string;
  kind: ChangeRequestAttentionKind;
  /** When it was submitted (review, waiting) or became stale (needs_update). */
  at: string;
}

/** The response of `verifications.mine`. */
export interface MyDocumentsResponse {
  attention: MyDocumentItem[];
  documents: MyDocumentItem[];
  changeRequests: MyChangeRequestItem[];
  /** The user's own open requests, waiting for review, newest first. */
  myChangeRequests: MyChangeRequestItem[];
}

/** A document with no owner, as returned by `verifications.unowned`. */
export interface UnownedDocumentItem {
  documentId: string;
  title: string;
  url: string;
  collectionName: string;
  unownedAt: string | null;
  openChangeRequestCount: number;
}

export interface VerificationCoverageItem {
  id: string;
  title: string;
  url: string;
  status: VerificationStatus;
}

export interface VerificationCoverage {
  verified: number;
  total: number;
  /** The first not-verified pages in tree order, capped. */
  notVerified: VerificationCoverageItem[];
  /** The full number of not-verified pages, may exceed notVerified.length. */
  notVerifiedCount: number;
}

/** The kind of external source a document or collection can be linked to. */
export enum LinkedSourceKind {
  SlackChannel = "slack_channel",
}

/** How a document's page is kept up to date when it is found Outdated. */
export enum MaintenanceMode {
  Manual = "manual",
  SelfMaintained = "self_maintained",
}

/** The author name of Change Requests drafted by the Maintenance Agent. */
export const MaintenanceAgentName = "Maintenance Agent";

/** A Slack message that contradicts a page, as fixed by an agent request. */
export interface AgentConflict {
  channelId: string;
  channelName: string;
  /** The Slack timestamp of the message. */
  messageTs: string;
  messageText: string;
  permalink: string;
  /** Why the message contradicts the page. */
  explanation: string;
  /** The contradicted text, quoted from the page. */
  pageQuote: string;
}

/** The Maintenance mode of a document or collection. */
export interface MaintenanceModeInfo {
  /** The target's own setting, or null when it follows its collection. */
  mode: MaintenanceMode | null;
  /** The collection's setting; equal to `mode` for a collection target. */
  collectionMode: MaintenanceMode | null;
  /** The mode that applies: own, else the collection's, else manual. */
  effective: MaintenanceMode;
}

/** A channel that applies to a document, directly or through its collection. */
export interface EffectiveChannel {
  channelId: string;
  name: string;
  source: "collection" | "document";
}

/** A cached public Slack channel offered in the channel picker. */
export interface SlackChannelItem {
  channelId: string;
  name: string;
}

/** A document due for a drift check, as served to the companion service. */
export interface DriftDueItem {
  documentId: string;
  title: string;
  /** The document as Markdown. */
  text: string;
  /** The hash to send back as `expectedHash` when marking Outdated. */
  contentHash: string;
  /** The time to send back as `expectedVerifiedAt` when marking Outdated. */
  verifiedAt: string;
  lastCheckedAt: string | null;
  /** Per channel id, the Slack timestamp the next check reads from. */
  channelCursors: Record<string, string>;
  channels: { channelId: string; name: string }[];
  /** The Maintenance mode that applies to the document. */
  maintenanceMode: MaintenanceMode;
  /** The newest open or Needs Rebase request by the agent, if any. */
  agentRequest: {
    id: string;
    status: "open" | "needs_rebase";
    conflicts: AgentConflict[];
  } | null;
}

/** A Needs Rebase agent request due for a redraft, as served to the companion. */
export interface RebaseDueItem {
  requestId: string;
  documentId: string;
  title: string;
  /** The document as Markdown without its title, as the draft edits apply to. */
  text: string;
  /** The hash of the document, to send back as the base of the redraft. */
  hash: string;
  /** Whether the document can still take change requests. */
  eligible: boolean;
  maintenanceMode: MaintenanceMode;
  /** The effective channels still in the cached channel list. */
  channels: { channelId: string; name: string }[];
  conflicts: AgentConflict[];
}
