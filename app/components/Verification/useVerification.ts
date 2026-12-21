import * as React from "react";
import type { VerificationInfo } from "../../../plugins/verification/shared/types";
import type Document from "~/models/Document";
import { client } from "~/utils/ApiClient";
import { refreshMyDocuments } from "./useMyDocuments";

/** The actions that can be performed on a document's verification. */
export type VerificationRoute =
  | "verify"
  | "flag"
  | "assign"
  | "claim"
  | "setPeriod";

/** How long to wait after an edit so the server processor can run first. */
const REFETCH_DELAY_MS = 2000;

const cache = new Map<string, VerificationInfo>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setCached(documentId: string, info: VerificationInfo) {
  cache.set(documentId, info);
  listeners.forEach((listener) => listener());
}

/**
 * Empties the shared verification cache. Used on logout and in tests.
 */
export function clearVerificationCache() {
  cache.clear();
  listeners.forEach((listener) => listener());
}

/**
 * Loads the verification info of a document and keeps it fresh. The info is
 * shared by every hook instance for the same document, so an action taken in
 * one place updates all consumers.
 *
 * @param document the document to load verification info for.
 * @returns the info (undefined until loaded), a refresh function and a function to perform an action.
 */
export function useVerification(document: Pick<Document, "id" | "updatedAt">): {
  info: VerificationInfo | undefined;
  refresh: () => Promise<void>;
  perform: (
    route: VerificationRoute,
    body: Record<string, unknown>
  ) => Promise<void>;
} {
  const documentId = document.id;
  const updatedAt = document.updatedAt;
  const info = React.useSyncExternalStore(subscribe, () =>
    cache.get(documentId)
  );
  const previous = React.useRef<{ id: string; updatedAt: string }>(undefined);

  const refresh = React.useCallback(async () => {
    try {
      const res = await client.post<{ data: VerificationInfo }>(
        "/verifications.info",
        {
          documentId,
        }
      );
      setCached(documentId, res.data);
    } catch {
      // The badge is optional; leave the previous state in place.
    }
  }, [documentId]);

  const perform = React.useCallback(
    async (route: VerificationRoute, body: Record<string, unknown>) => {
      const res = await client.post<{ data: VerificationInfo }>(
        `/verifications.${route}`,
        { documentId, ...body }
      );
      setCached(documentId, res.data);
      void refreshMyDocuments();
    },
    [documentId]
  );

  React.useEffect(() => {
    const last = previous.current;
    previous.current = { id: documentId, updatedAt };

    if (last && last.id === documentId && last.updatedAt === updatedAt) {
      return;
    }

    // Wait only when the same document was edited, not on first load or navigation.
    if (!last || last.id !== documentId) {
      void refresh();
      return;
    }

    const timer = setTimeout(() => void refresh(), REFETCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [documentId, updatedAt, refresh]);

  return {
    info,
    refresh,
    perform,
  };
}
