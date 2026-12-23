import * as React from "react";
import type {
  MaintenanceMode,
  MaintenanceModeInfo,
} from "../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";

type Target = { documentId?: string; collectionId?: string };

/**
 * Loads and changes the Maintenance mode of a collection or document.
 *
 * @param target the collection or document.
 * @returns the mode info, and a function to change the mode. A null mode makes
 * a document follow its collection.
 */
export function useMaintenanceMode(target: Target) {
  const { collectionId, documentId } = target;
  const [info, setInfo] = React.useState<MaintenanceModeInfo>();
  const [error, setError] = React.useState<string>();
  const [saving, setSaving] = React.useState(false);

  const body = React.useMemo(
    () => (collectionId ? { collectionId } : { documentId }),
    [collectionId, documentId]
  );

  React.useEffect(() => {
    let cancelled = false;
    client
      .post<{ data: MaintenanceModeInfo }>("/maintenanceModes.info", body)
      .then((res) => {
        if (!cancelled) {
          setInfo(res.data);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setError(err.message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [body]);

  const setMode = React.useCallback(
    async (mode: MaintenanceMode | null) => {
      setSaving(true);
      setError(undefined);
      try {
        const res = await client.post<{ data: MaintenanceModeInfo }>(
          "/maintenanceModes.set",
          { ...body, mode }
        );
        setInfo(res.data);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setSaving(false);
      }
    },
    [body]
  );

  return { info, error, saving, setMode };
}
