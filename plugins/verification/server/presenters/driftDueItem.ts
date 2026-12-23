import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import type {
  Document,
  DocumentVerification,
  DriftCheck,
} from "@server/models";
import type { ChangeRequest } from "@server/models";
import type { ChangeRequestStatus } from "../../shared/changeRequests";
import type {
  DriftDueItem,
  EffectiveChannel,
  MaintenanceMode,
} from "../../shared/types";
import { VerificationRules } from "../VerificationRules";

/**
 * Presents a Verified document for a drift check by the companion service.
 *
 * @param verification the verification state of the document.
 * @param document the document, with its content loaded.
 * @param channels the effective channels of the document.
 * @param check the last drift check of the document, if any.
 * @param maintenanceMode the effective Maintenance mode of the document.
 * @param agentRequest the newest open or Needs Rebase request by the agent.
 * @returns the drift due item.
 */
export async function presentDriftDueItem(
  verification: DocumentVerification,
  document: Document,
  channels: EffectiveChannel[],
  check: DriftCheck | undefined,
  maintenanceMode: MaintenanceMode,
  agentRequest?: ChangeRequest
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
    maintenanceMode,
    agentRequest: agentRequest
      ? {
          id: agentRequest.id,
          status: agentRequest.status as
            | ChangeRequestStatus.Open
            | ChangeRequestStatus.NeedsRebase,
          conflicts: agentRequest.agentConflicts ?? [],
        }
      : null,
  };
}
