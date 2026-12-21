import * as React from "react";
import type { MyDocumentsResponse } from "../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";

interface MyDocumentsState {
  data: MyDocumentsResponse | undefined;
  error: boolean;
}

let state: MyDocumentsState = { data: undefined, error: false };
let requested = false;
let latestRequest = 0;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return state;
}

function setState(next: MyDocumentsState) {
  state = next;
  listeners.forEach((listener) => listener());
}

/**
 * Fetches the documents of the current user and updates every consumer. On
 * failure the previous data is kept and the error flag is set.
 *
 * @returns a promise that resolves once the request has settled.
 */
export async function refreshMyDocuments(): Promise<void> {
  requested = true;
  const request = ++latestRequest;

  try {
    const res = await client.post<{ data: MyDocumentsResponse }>(
      "/verifications.mine",
      {}
    );
    if (request === latestRequest) {
      setState({ data: res.data, error: false });
    }
  } catch {
    if (request !== latestRequest) {
      return;
    }
    setState({ data: state.data, error: true });
  }
}

/**
 * Empties the shared cache, so the next consumer loads afresh. Used on logout and in tests.
 */
export function clearMyDocumentsCache() {
  requested = false;
  latestRequest++;
  setState({ data: undefined, error: false });
}

/**
 * Loads the documents the current user owns, sorted into attention rows. The
 * result is shared by every hook instance, so the sidebar and the page use a
 * single request.
 *
 * @returns the data (undefined until loaded), whether the last request failed and a refresh function.
 */
export function useMyDocuments(): {
  data: MyDocumentsResponse | undefined;
  error: boolean;
  refresh: () => Promise<void>;
} {
  const { data, error } = React.useSyncExternalStore(subscribe, getSnapshot);

  React.useEffect(() => {
    if (!requested) {
      void refreshMyDocuments();
    }
  }, []);

  return { data, error, refresh: refreshMyDocuments };
}
