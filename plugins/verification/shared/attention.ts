import {
  AttentionKind,
  ExpiringSoonDays,
  type MyDocumentItem,
  VerificationStatus,
} from "./types";

const DayMs = 24 * 60 * 60 * 1000;

const attentionOrder: Record<AttentionKind, number> = {
  [AttentionKind.Outdated]: 0,
  [AttentionKind.Expiring]: 1,
  [AttentionKind.Unverified]: 2,
};

/**
 * Classifies why a document needs its owner's attention, if at all.
 *
 * @param status the verification status of the document.
 * @param validUntil when the verification expires, if verified.
 * @param now the current time.
 * @returns the kind of attention needed, or null if none is needed.
 */
export function attentionFor(
  status: VerificationStatus,
  validUntil: Date | null,
  now: Date
): AttentionKind | null {
  if (status === VerificationStatus.Outdated) {
    return AttentionKind.Outdated;
  }
  if (status === VerificationStatus.Unverified) {
    return AttentionKind.Unverified;
  }
  if (
    validUntil &&
    validUntil.getTime() - now.getTime() <= ExpiringSoonDays * DayMs
  ) {
    return AttentionKind.Expiring;
  }
  return null;
}

/**
 * Filters documents to those needing attention and sorts them: outdated
 * (oldest first), expiring soon (soonest first), then unverified (by title).
 *
 * @param items the documents to filter and sort.
 * @returns a new array of the documents that need attention, in order.
 */
export function sortAttention(items: MyDocumentItem[]): MyDocumentItem[] {
  return items
    .filter((item) => item.attention !== null)
    .sort((a, b) => {
      if (a.attention === null || b.attention === null) {
        return 0;
      }
      if (a.attention !== b.attention) {
        return attentionOrder[a.attention] - attentionOrder[b.attention];
      }
      switch (a.attention) {
        case AttentionKind.Outdated:
          return compareTimes(a.outdatedAt, b.outdatedAt);
        case AttentionKind.Expiring:
          return compareTimes(a.validUntil, b.validUntil);
        default:
          return a.title.localeCompare(b.title, undefined, {
            sensitivity: "base",
          });
      }
    });
}

/** Compares two optional times, a missing time last. Equal times give 0. */
function compareTimes(a: string | null, b: string | null): number {
  const left = timeOf(a);
  const right = timeOf(b);
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function timeOf(value: string | null): number {
  return value ? new Date(value).getTime() : Number.POSITIVE_INFINITY;
}
