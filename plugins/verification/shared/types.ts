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
