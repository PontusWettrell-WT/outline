import * as React from "react";
import { toast } from "sonner";
import { client } from "~/utils/ApiClient";

/** The stored and effective period at one level. */
export interface PeriodSetting {
  /** The stored period in months, null when inheriting. */
  months: number | null;
  /** The period in effect at that level. */
  effective: number;
}

/**
 * Loads and saves the Verification Period of a collection, or of the
 * workspace when no collection is given.
 *
 * @param collectionId the collection, or undefined for the workspace.
 * @returns the setting, the period inherited from the workspace, and a save function.
 */
export function usePeriodSetting(collectionId?: string): {
  setting: PeriodSetting | undefined;
  inheritedMonths: number | undefined;
  save: (months: number | null) => Promise<void>;
  saving: boolean;
} {
  const [setting, setSetting] = React.useState<PeriodSetting>();
  const [workspace, setWorkspace] = React.useState<PeriodSetting>();
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const own = await client.post<{ data: PeriodSetting }>(
          "/verifications.periods",
          { collectionId }
        );
        const parent = collectionId
          ? await client.post<{ data: PeriodSetting }>(
              "/verifications.periods",
              {}
            )
          : own;
        if (!cancelled) {
          setSetting(own.data);
          setWorkspace(parent.data);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  const save = React.useCallback(
    async (months: number | null) => {
      setSaving(true);
      try {
        const res = await client.post<{ data: PeriodSetting }>(
          "/verifications.setPeriod",
          { collectionId, months }
        );
        setSetting(res.data);
        if (!collectionId) {
          setWorkspace(res.data);
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      } finally {
        setSaving(false);
      }
    },
    [collectionId]
  );

  return {
    setting,
    inheritedMonths: collectionId ? workspace?.effective : undefined,
    save,
    saving,
  };
}
