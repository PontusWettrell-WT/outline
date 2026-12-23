import type { ChangeRequest, Document } from "@server/models";
import { DocumentHelper } from "@server/models/helpers/DocumentHelper";
import type {
  EffectiveChannel,
  MaintenanceMode,
  RebaseDueItem,
} from "../../shared/types";
import { VerificationRules } from "../VerificationRules";

/**
 * Presents a Needs Rebase agent request for a redraft by the companion.
 *
 * @param request the Needs Rebase request by the agent.
 * @param document the document of the request, with its content loaded.
 * @param channels the effective channels still in the cached channel list.
 * @param maintenanceMode the effective Maintenance mode of the document.
 * @returns the rebase due item.
 */
export async function presentRebaseDueItem(
  request: ChangeRequest,
  document: Document,
  channels: EffectiveChannel[],
  maintenanceMode: MaintenanceMode
): Promise<RebaseDueItem> {
  return {
    requestId: request.id,
    documentId: document.id,
    title: document.title,
    text: await DocumentHelper.toMarkdown(document, { includeTitle: false }),
    hash: VerificationRules.contentHash(document),
    eligible: await VerificationRules.isEligible(document),
    maintenanceMode,
    channels: channels.map(({ channelId, name }) => ({ channelId, name })),
    conflicts: request.agentConflicts ?? [],
  };
}
