import { Op } from "sequelize";
import type { Transaction } from "sequelize";
import type { Document } from "@server/models";
import { LinkedSource, SlackChannel } from "@server/models";
import { LinkedSourceKind } from "../shared/types";
import type { EffectiveChannel } from "../shared/types";

/**
 * Computes the channels that apply to each of the given documents: the
 * channels linked to the document's collection plus the ones linked to the
 * document itself, minus any inherited channel the document excludes. Links
 * are not inherited from parent documents. The result is sorted by name.
 *
 * @param documents the documents to compute channels for.
 * @param transaction an optional transaction to read within.
 * @returns the effective channels, keyed by document id.
 */
export async function effectiveChannelsFor(
  documents: Document[],
  transaction?: Transaction
): Promise<Map<string, EffectiveChannel[]>> {
  const result = new Map<string, EffectiveChannel[]>();
  if (!documents.length) {
    return result;
  }

  const collectionIds = [
    ...new Set(documents.map((d) => d.collectionId).filter(Boolean)),
  ] as string[];

  const [collectionRows, documentRows] = await Promise.all([
    collectionIds.length
      ? LinkedSource.findAll({
          where: {
            collectionId: { [Op.in]: collectionIds },
            kind: LinkedSourceKind.SlackChannel,
            excluded: false,
          },
          transaction,
        })
      : Promise.resolve([]),
    LinkedSource.findAll({
      where: {
        documentId: { [Op.in]: documents.map((d) => d.id) },
        kind: LinkedSourceKind.SlackChannel,
      },
      transaction,
    }),
  ]);

  for (const document of documents) {
    const own = documentRows.filter((row) => row.documentId === document.id);
    const excluded = new Set(
      own.filter((row) => row.excluded).map((row) => row.externalId)
    );
    const channels = new Map<string, EffectiveChannel>();

    for (const row of collectionRows) {
      if (
        row.collectionId === document.collectionId &&
        !excluded.has(row.externalId)
      ) {
        channels.set(row.externalId, {
          channelId: row.externalId,
          name: row.name,
          source: "collection",
        });
      }
    }
    for (const row of own) {
      if (!row.excluded && !channels.has(row.externalId)) {
        channels.set(row.externalId, {
          channelId: row.externalId,
          name: row.name,
          source: "document",
        });
      }
    }

    result.set(
      document.id,
      [...channels.values()].sort((a, b) => a.name.localeCompare(b.name))
    );
  }

  return result;
}

/**
 * Computes the channels that apply to a single document.
 *
 * @param document the document to compute channels for.
 * @param transaction an optional transaction to read within.
 * @returns the effective channels, sorted by name.
 */
export async function effectiveChannels(
  document: Document,
  transaction?: Transaction
): Promise<EffectiveChannel[]> {
  const map = await effectiveChannelsFor([document], transaction);
  return map.get(document.id) ?? [];
}

/**
 * Computes the effective channels of each document, keeping only those still
 * in the cached channel list. The hourly sync drops channels that became
 * shared, were archived or were deleted, and those must no longer be read
 * even though they are still linked.
 *
 * @param documents the documents to compute channels for.
 * @param teamId the team whose cached channel list applies.
 * @returns the readable channels, keyed by document id.
 */
export async function cachedChannelsFor(
  documents: Document[],
  teamId: string
): Promise<Map<string, EffectiveChannel[]>> {
  const channels = await effectiveChannelsFor(documents);
  const linkedIds = [
    ...new Set(
      [...channels.values()].flat().map((channel) => channel.channelId)
    ),
  ];
  const cached = linkedIds.length
    ? await SlackChannel.findAll({
        where: { teamId, channelId: linkedIds },
        attributes: ["channelId"],
      })
    : [];
  const cachedIds = new Set(cached.map((c) => c.channelId));

  return new Map(
    [...channels].map(([documentId, list]) => [
      documentId,
      list.filter((channel) => cachedIds.has(channel.channelId)),
    ])
  );
}
