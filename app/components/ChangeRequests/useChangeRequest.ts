import * as React from "react";
import { toast } from "sonner";
import type { ChangeRequestItem } from "../../../plugins/verification/shared/changeRequests";
import { refreshMyDocuments } from "~/components/Verification/useMyDocuments";
import { client } from "~/utils/ApiClient";
import { ConflictError } from "~/utils/errors";

export type ChangeRequestAction =
  | "update"
  | "submit"
  | "withdraw"
  | "rebase"
  | "accept"
  | "reject";

/** Actions that change what My documents lists. */
const REFRESHING_ACTIONS: ChangeRequestAction[] = [
  "submit",
  "withdraw",
  "rebase",
  "accept",
  "reject",
];

/**
 * Runs an action on the change request. Resolves to the updated request, to
 * null when the action succeeded without one (a withdrawn Draft is deleted),
 * or to undefined when the action failed.
 */
export type PerformChangeRequestAction = (
  action: ChangeRequestAction,
  body?: object
) => Promise<ChangeRequestItem | null | undefined>;

/**
 * Loads a change request and performs actions on it.
 *
 * @param id the ID of the change request.
 * @returns the request, a load error, `perform` to run an action, whether the
 * last action failed with a conflict (and the server's message for it), and
 * `reload`.
 */
export function useChangeRequest(id: string) {
  const [request, setRequest] = React.useState<ChangeRequestItem>();
  const [error, setError] = React.useState<Error>();
  const [conflictMessage, setConflictMessage] = React.useState<string>();

  const reload = React.useCallback(async () => {
    try {
      const res = await client.post<{ data: ChangeRequestItem }>(
        "/changeRequests.info",
        { id }
      );
      setRequest(res.data);
      setError(undefined);
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    }
  }, [id]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const perform = React.useCallback<PerformChangeRequestAction>(
    async (action, body) => {
      setConflictMessage(undefined);
      try {
        const res = await client.post<{ data?: ChangeRequestItem }>(
          `/changeRequests.${action}`,
          { id, ...body }
        );
        if (REFRESHING_ACTIONS.includes(action)) {
          void refreshMyDocuments();
        }
        if (!res.data) {
          return null;
        }
        setRequest(res.data);
        return res.data;
      } catch (err) {
        if (err instanceof ConflictError) {
          // The caller shows the conflict in place, with a way to resolve it.
          setConflictMessage(err.message);
        } else {
          toast.error(err instanceof Error ? err.message : String(err));
        }
        return undefined;
      }
    },
    [id]
  );

  return {
    request,
    error,
    conflict: conflictMessage !== undefined,
    conflictMessage,
    perform,
    reload,
  };
}
