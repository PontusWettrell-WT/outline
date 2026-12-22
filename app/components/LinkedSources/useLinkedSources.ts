import * as React from "react";
import type {
  EffectiveChannel,
  SlackChannelItem,
} from "../../../plugins/verification/shared/types";
import { client } from "~/utils/ApiClient";

type Target = { collectionId: string } | { documentId: string };

/**
 * Loads and changes the Slack channels linked to a collection or document.
 *
 * @param target the collection or document.
 * @returns the effective channels, and functions to link and unlink one.
 */
export function useLinkedSources(target: Target) {
  const collectionId = "collectionId" in target ? target.collectionId : null;
  const documentId = "documentId" in target ? target.documentId : null;
  const [channels, setChannels] = React.useState<EffectiveChannel[]>();
  const [error, setError] = React.useState<string>();
  const [saving, setSaving] = React.useState(false);

  const body = React.useMemo(
    () => (collectionId ? { collectionId } : { documentId }),
    [collectionId, documentId]
  );

  React.useEffect(() => {
    let cancelled = false;
    client
      .post<{ data: EffectiveChannel[] }>("/linkedSources.list", body)
      .then((res) => {
        if (!cancelled) {
          setChannels(res.data);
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

  const change = React.useCallback(
    async (route: "create" | "delete", channelId: string) => {
      setSaving(true);
      setError(undefined);
      try {
        const res = await client.post<{ data: EffectiveChannel[] }>(
          `/linkedSources.${route}`,
          { ...body, channelId }
        );
        setChannels(res.data);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setSaving(false);
      }
    },
    [body]
  );

  const add = React.useCallback(
    (channelId: string) => change("create", channelId),
    [change]
  );
  const remove = React.useCallback(
    (channelId: string) => change("delete", channelId),
    [change]
  );

  return { channels, error, saving, add, remove };
}

/**
 * Searches the cached public Slack channels.
 *
 * @param query the text to search for, empty for the first channels.
 * @param enabled whether to search at all.
 * @returns `loaded` is false until the lookup answered, `failed` is true when
 * it errored, otherwise `items` holds the matches.
 */
export function useSlackChannels(query: string, enabled: boolean) {
  const [state, setState] = React.useState<{
    query: string;
    items: SlackChannelItem[] | undefined;
  }>();

  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    client
      .post<{ data: SlackChannelItem[] }>(
        "/slackChannels.list",
        query ? { query } : {}
      )
      .then((res) => {
        if (!cancelled) {
          setState({ query, items: res.data });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ query, items: undefined });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [query, enabled]);

  const answered = enabled && state?.query === query;
  return {
    loaded: answered,
    failed: answered && state?.items === undefined,
    items: (answered ? state?.items : undefined) ?? [],
  };
}
