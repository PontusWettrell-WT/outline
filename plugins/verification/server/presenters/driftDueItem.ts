import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import type {
  Document,
  DocumentVerification,
  DriftCheck,
} from "@server/models";
import type { DriftDueItem, EffectiveChannel } from "../../shared/types";
import { VerificationRules } from "../VerificationRules";

/**
 * Presents a Verified document for a drift check by the companion service.
 *
 * @param verification the verification state of the document.
 * @param document the document, with its content loaded.
 * @param channels the effective channels of the document.
 * @param check the last drift check of the document, if any.
 * @returns the drift due item.
 */
export async function presentDriftDueItem(
  verification: DocumentVerification,
  document: Document,
  channels: EffectiveChannel[],
  check?: DriftCheck
): Promise<DriftDueItem> {
  return {
    documentId: document.id,
    title: document.title,
    text: await DocumentHelper.toMarkdown(document),
    contentHash: VerificationRules.contentHash(document),
    verifiedAt: (verification.verifiedAt as Date).toISOString(),
    lastCheckedAt: check?.lastCheckedAt?.toISOString() ?? null,
    channelCursors: check?.channelCursors ?? {},
    channels: channels.map(({ channelId, name }) => ({ channelId, name })),
  };
}
