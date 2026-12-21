import * as React from "react";
import type { VerificationCoverage } from "../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";

type CoverageTarget = { collectionId: string } | { documentId: string };

/**
 * Loads the verification coverage of a collection or of the pages below a
 * document. Failures leave the coverage undefined, so the UI simply hides.
 *
 * @param target the collection or document to load coverage for.
 * @returns the coverage (undefined until loaded) and whether it is loading.
 */
export function useVerificationCoverage(target: CoverageTarget): {
  coverage: VerificationCoverage | undefined;
  loading: boolean;
} {
  const collectionId = "collectionId" in target ? target.collectionId : null;
  const documentId = "documentId" in target ? target.documentId : null;
  const [state, setState] = React.useState<{
    key: string;
    coverage: VerificationCoverage | undefined;
  }>();
  const key = `${collectionId ?? ""}|${documentId ?? ""}`;

  React.useEffect(() => {
    let cancelled = false;
    const body = collectionId ? { collectionId } : { documentId };

    client
      .post<{ data: VerificationCoverage }>("/verifications.coverage", body)
      .then((res) => {
        if (!cancelled) {
          setState({ key, coverage: res.data });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ key, coverage: undefined });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [collectionId, documentId, key]);

  const current = state?.key === key ? state : undefined;
  return { coverage: current?.coverage, loading: !current };
}
